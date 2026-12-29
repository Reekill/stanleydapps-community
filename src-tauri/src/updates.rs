//! Direct desktop packages only. No network access in local or store builds.
#[cfg(desktop)]
fn config() -> Option<(&'static str, &'static str)> {
    if option_env!("SDA_CHANNEL") != Some("direct") {
        return None;
    }
    let key = option_env!("SDA_COMMUNITY_UPDATE_KEY")?;
    let url = option_env!("SDA_COMMUNITY_UPDATE_URL")?;
    if key.trim().is_empty() || !valid_feed(url) {
        return None;
    }
    Some((key, url))
}
#[cfg(desktop)]
fn valid_feed(raw: &str) -> bool {
    tauri::Url::parse(raw).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && url.query().is_none()
            && url.path().ends_with("/community/stable/latest.json")
    })
}
#[cfg(desktop)]
pub fn attach(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    if let Some((key, _)) = config() {
        return builder.plugin(tauri_plugin_updater::Builder::new().pubkey(key).build());
    }
    builder
}
#[cfg(desktop)]
fn approved(url: &tauri::Url, feed: &tauri::Url, version: &str) -> bool {
    url.origin() == feed.origin()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path().starts_with(&format!(
            "{}/{}/",
            feed.path().trim_end_matches("/latest.json"),
            version
        ))
}
#[tauri::command]
pub async fn updates(app: tauri::AppHandle, expected: Option<String>) -> Result<String, String> {
    #[cfg(desktop)]
    if let Some((_, raw)) = config() {
        use tauri_plugin_updater::UpdaterExt;
        let feed = tauri::Url::parse(raw).map_err(|_| "configuration")?;
        let updater = app
            .updater_builder()
            .endpoints(vec![feed.clone()])
            .map_err(|_| "configuration")?
            .timeout(std::time::Duration::from_secs(25))
            .configure_client(|client| client.redirect(updater_http::redirect::Policy::none()))
            .build()
            .map_err(|_| "configuration")?;
        let Some(update) = updater.check().await.map_err(|_| "network")? else {
            return Ok("current".into());
        };
        if !approved(&update.download_url, &feed, &update.version)
            || update.signature.trim().is_empty()
        {
            return Err("invalid".into());
        }
        if let Some(v) = expected {
            if v != update.version {
                return Err("changed".into());
            }
            update
                .download_and_install(|_, _| {}, || {})
                .await
                .map_err(|_| "install")?;
            app.restart()
        }
        return Ok(update.version);
    }
    let _ = (app, expected);
    Ok("offline".into())
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    #[test]
    fn update_boundaries() {
        let url = "https://example.invalid/releases/community/stable/latest.json";
        assert!(valid_feed(url));
        assert!(!valid_feed(&url.replace("https:", "http:")));
        assert!(!valid_feed(&url.replace("/community/", "/other/")));
        let feed = tauri::Url::parse(url).unwrap();
        let file = feed.join("2.0.0/build.msi").unwrap();
        assert!(approved(&file, &feed, "2.0.0"));
        assert!(!approved(&file, &feed, "2.0.1"));
        assert!(!approved(
            &file
                .join("https://other.invalid/releases/community/stable/2.0.0/build.msi")
                .unwrap(),
            &feed,
            "2.0.0"
        ));
    }
}
