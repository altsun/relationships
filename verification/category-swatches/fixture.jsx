import { createRoot } from "react-dom/client";
import CategoriesPage from "@/pages/CategoriesPage";

const presets = [
  ["#3b82f6", "Xanh dương"], ["#ef4444", "Đỏ"], ["#10b981", "Xanh ngọc"],
  ["#f59e0b", "Vàng hổ phách"], ["#8b5cf6", "Tím"], ["#ec4899", "Hồng"],
  ["#06b6d4", "Xanh lơ"], ["#84cc16", "Xanh lá mạ"], ["#f97316", "Cam"],
  ["#6b7280", "Xám"],
];
const host = document.getElementById("root");
createRoot(host).render(<CategoriesPage />);
const settle = () => new Promise(resolve => setTimeout(resolve, 500));
const rgb = hex => hex.match(/\w\w/g).map(pair => parseInt(pair, 16)).join(", ");

function check(selected) {
  const buttons = host.querySelectorAll("button[style]");
  if (buttons.length !== presets.length) throw Error("Wrong preset count");
  presets.forEach(([hex, name], index) => {
    const button = buttons[index];
    if (button.computedRole !== "button" || button.computedName !== name) throw Error("Wrong name " + hex);
    if (button.style.backgroundColor !== "rgb(" + rgb(hex) + ")") throw Error("Wrong color " + hex);
    const expectedBorder = hex === selected ? "rgb(30, 64, 175)" : "transparent";
    if (button.style.borderColor !== expectedBorder) throw Error("Wrong border " + hex);
    if (button.getAttribute("aria-pressed") !== String(hex === selected)) throw Error("Wrong pressed " + hex);
  });
  return buttons;
}

async function run() {
  await settle();
  host.querySelectorAll("button")[1].click();
  await settle();
  check("#123456");
  host.querySelector("input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  host.querySelector("button").click();
  await settle();
  const buttons = check("#3b82f6");
  buttons[1].click();
  await settle();
  check("#ef4444");

  buttons[1].style.borderColor = "transparent";
  try {
    check("#ef4444");
    throw Error("Accepted stale border");
  } catch (error) {
    if (error.message !== "Wrong border #ef4444") throw error;
  } finally {
    buttons[1].style.borderColor = "#1e40af";
  }

  buttons[0].setAttribute("aria-pressed", "true");
  try {
    check("#ef4444");
  } catch (error) {
    if (error.message !== "Wrong pressed #3b82f6") throw error;
    host.dataset.result = "passed";
    return;
  }
  throw Error("Accepted stale selection");
}
run().catch(error => { host.dataset.result = error.message; });
