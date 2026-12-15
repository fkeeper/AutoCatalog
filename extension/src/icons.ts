// Local vector paths keep toolbar actions legible at different zoom levels.
const paths = {
  refresh: "M21 10a9 9 0 1 0-1 7M21 4v6h-6",
  stop: "M7 7h10v10H7z",
  move: "M3 5h18v14H3zM15 5v14M6 12h6m-3-3 3 3-3 3",
  menu: "M3 5h18M3 12h18M3 19h18",
  eye: "M2 12Q6 5 12 5t10 7q-4 7-10 7T2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  eyeOff:
    "M3 3l18 18M6 7Q3 9 2 12q4 7 10 7 2 0 4-1M9 5.5Q10 5 12 5q6 0 10 7-1 2-3 4M9 10a3 3 0 0 0 4 4",
  expand: "M4 10 2 15v5h20v-5l-2-5M2 15h6l1 2h6l1-2h6M12 3v9m-4-4 4 4 4-4",
  collapse: "M4 10 2 15v5h20v-5l-2-5M2 15h6l1 2h6l1-2h6M12 12V3M8 7l4-4 4 4",
  export: "M12 15V3m-5 5 5-5 5 5M7 11H5q-2 0-2 2v6q0 2 2 2h14q2 0 2-2v-6q0-2-2-2h-2",
  star: "m12 2 3.1 6.5 7 1-5.1 5 1.2 7L12 18l-6.2 3.5 1.2-7-5.1-5 7-1Z",
  top: "M5 4h14M12 20V8m-6 6 6-6 6 6",
  bottom: "M5 20h14M12 4v12m-6-6 6 6 6-6",
  jump: "M5 19 19 5M6 5h13v13",
  locate: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 2v5m0 10v5M2 12h5m10 0h5",
  edit: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1ZM14 6l4 4",
  cancel: "m6 6 12 12M18 6 6 18",
  confirm: "m4 12 5 5L20 6",
};
export function icon(button: Element, name: keyof typeof paths, label: string, hint = label) {
  button.setAttribute("aria-label", label);
  button.setAttribute("title", hint);
  if (button.getAttribute("data-icon") === name) return;
  button.setAttribute("data-icon", name);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  button.replaceChildren(svg);
}
