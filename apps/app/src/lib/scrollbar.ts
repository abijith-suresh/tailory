/**
 * Runs in <head> before the first paint: sets `--scrollbar` on <html> to the width of a scrollbar
 * here, which CSS can't ask for. Nothing where scrollbars lie over the page. Zooming changes it,
 * which resizes the window. See layout.css.
 */
export const SCROLLBAR_SCRIPT = `(function(){var d=document.documentElement,m=function(){var p=document.createElement("div");p.style.cssText="position:absolute;visibility:hidden;overflow:scroll;width:100px;height:100px";d.appendChild(p);d.style.setProperty("--scrollbar",p.offsetWidth-p.clientWidth+"px");p.remove()};m();addEventListener("resize",m)})()`;
