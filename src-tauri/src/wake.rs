//! Per-user, opt-in sign-in startup. No secret is passed on the command line.
use super::{Auth, R};
use serde_json::{json, Value};
use std::io::ErrorKind;
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_NOT_FOUND},
    Security::Credentials::*,
};
use winreg::{
    enums::{HKEY_CURRENT_USER, KEY_SET_VALUE},
    RegKey,
};
#[cfg(test)]
const NAME: &str = concat!(env!("CARGO_PKG_NAME"), "-isolated-wake-check");
#[cfg(test)]
const RUN: &str = concat!(r"Software\StanleyDApps-Test-", env!("CARGO_PKG_NAME"));
#[cfg(not(test))]
const NAME: &str = env!("CARGO_PKG_NAME");
#[cfg(not(test))]
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
fn wide(v: &str) -> Vec<u16> {
    v.encode_utf16().chain([0]).collect()
}
fn cred_key() -> Vec<u16> {
    wide(&format!("{NAME}/wake/v1"))
}
pub(super) fn saved() -> Option<Value> {
    let target = cred_key();
    unsafe {
        let mut ptr = std::ptr::null_mut();
        if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) == 0 || ptr.is_null() {
            return None;
        }
        let data = &*ptr;
        let size = data.CredentialBlobSize as usize;
        let value = if (1..=2560).contains(&size) && !data.CredentialBlob.is_null() {
            serde_json::from_slice(std::slice::from_raw_parts(data.CredentialBlob, size)).ok()
        } else {
            None
        };
        CredFree(ptr.cast());
        value
    }
}
fn write_config(v: &Value) -> R<()> {
    let mut data = v.to_string().into_bytes();
    if data.len() > 2560 {
        return Err("startup");
    }
    let mut target = cred_key();
    let mut user = wide(NAME);
    let item = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        UserName: user.as_mut_ptr(),
        CredentialBlobSize: data.len() as u32,
        CredentialBlob: data.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    if unsafe { CredWriteW(&item, 0) } == 0 {
        return Err("startup");
    }
    Ok(())
}
pub(super) fn clear() -> R<()> {
    let target = cred_key();
    let erased = unsafe {
        CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) != 0 || GetLastError() == ERROR_NOT_FOUND
    };
    let r = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(RUN, KEY_SET_VALUE)
        .and_then(|key| key.delete_value(NAME));
    if !erased || r.is_err_and(|e| e.kind() != ErrorKind::NotFound) {
        return Err("startup");
    }
    Ok(())
}
pub(super) fn enable(auth: &Auth) -> R<()> {
    let exe = std::env::current_exe().map_err(|_| "startup")?;
    let cmd = format!("\"{}\" --receive", exe.to_str().ok_or("startup")?);
    if cmd.encode_utf16().count() > 259 {
        return Err("startup");
    }
    let data = if auth.header == "cookie" {
        use sha2::{Digest, Sha256};
        json!({"account":true,"binding":format!("{:x}",Sha256::digest(auth.credential.as_bytes()))})
    } else {
        json!({"account":false,"origin":auth.origin,"token":auth.credential.strip_prefix("Bearer ").ok_or("startup")?})
    };
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(RUN)
        .map_err(|_| "startup")?;
    write_config(&data)?;
    if key.set_value(NAME, &cmd).is_err() {
        let _ = clear();
        return Err("startup");
    }
    Ok(())
}
pub(super) fn browser(url: &str) -> R<()> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    let scheme = if NAME.ends_with("community") {
        "sda-community"
    } else {
        "sda-console"
    };
    let path = format!(r"Software\Classes\{scheme}");
    let exe = std::env::current_exe().map_err(|_| "startup")?;
    let install = || -> std::io::Result<()> {
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(path)?;
        key.set_value("", &format!("URL:{NAME}"))?;
        key.set_value("URL Protocol", &"")?;
        let (cmd, _) = key.create_subkey(r"shell\open\command")?;
        // Waking the receiver never consumes arguments from a URL.
        cmd.set_value("", &format!("\"{}\" --wake", exe.display()))
    };
    install().map_err(|_| "startup")?;
    let uri = wide(url);
    let open = wide("open");
    let r = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            open.as_ptr(),
            uri.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if r as isize <= 32 {
        return Err("browser");
    }
    Ok(())
}

#[cfg(test)]
#[test]
#[ignore = "Needs an interactive Windows session. Uses an inert registry key and a disposable credential."]
fn wake_profile_roundtrip() {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    assert!(saved().is_none() && hkcu.open_subkey(RUN).is_err());
    let custom = Auth::custom(
        &json!({"origin":"https://example.invalid","token":"sandbox-only-for-wake-check-1234"}),
    )
    .unwrap();
    enable(&custom).unwrap();
    let cmd: String = hkcu.open_subkey(RUN).unwrap().get_value(NAME).unwrap();
    assert!(
        cmd.ends_with(" --receive") && !cmd.contains("sandbox") && !cmd.contains("example.invalid")
    );
    let restored = Auth::custom(&saved().unwrap()).unwrap();
    assert_eq!(restored.credential, custom.credential);
    let account = Auth {
        origin: "https://example.invalid".into(),
        header: "cookie",
        credential: "qa-account-session".into(),
    };
    enable(&account).unwrap();
    let profile = saved().unwrap();
    assert_eq!(profile["account"], true);
    assert!(!profile.to_string().contains("qa-account-session"));
    clear().unwrap();
    assert!(saved().is_none());
    assert!(hkcu
        .open_subkey(RUN)
        .unwrap()
        .get_value::<String, _>(NAME)
        .is_err());
    hkcu.delete_subkey(RUN).unwrap();
}

pub(super) fn remember_device(auth:&Auth)->R<()>{
 let token=auth.credential.strip_prefix("Bearer ").ok_or("token")?;
 write_config(&json!({"account":false,"manual":true,"origin":auth.origin,"token":token}))
}
