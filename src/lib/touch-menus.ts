/** Touch: open dropdown menus on a real tap only, so scrolling over them never opens them. */
if (typeof window !== "undefined") {
  const trigger = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('[aria-haspopup="menu"]');
  window.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch" && trigger(e)) e.stopPropagation(); }, true);
  window.addEventListener("click", (e) => {
    const t = trigger(e);
    if (t && (e as PointerEvent).pointerType === "touch") {
      t.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
    }
  }, true);
}
