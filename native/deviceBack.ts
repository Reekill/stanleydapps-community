import { useEffect } from "react";

// Android dispatches a cancelable event before backgrounding the activity.
// A child view may consume Back before navigation changes the active section.
export function useDeviceBack(handle: () => boolean, child = false) {
  useEffect(() => {
    const name=child?"sda-child-back":"sda-back";
    const onBack = (event: Event) => {
      if (event.defaultPrevented) return;
      const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (dialog) {
        event.preventDefault();
        dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        return;
      }
      const expanded = Array.from(document.querySelectorAll<HTMLDetailsElement>("main details[open]")).filter(item=>item.getClientRects().length).at(-1);
      if (expanded) {
        event.preventDefault();
        expanded.open = false;
        expanded.querySelector("summary")?.scrollIntoView({ block: "nearest" });
        return;
      }
      if(!child && !window.dispatchEvent(new Event("sda-child-back",{cancelable:true}))){
        event.preventDefault();
        return;
      }
      if (handle()) event.preventDefault();
    };
    window.addEventListener(name, onBack);
    return () => window.removeEventListener(name, onBack);
  });
}
