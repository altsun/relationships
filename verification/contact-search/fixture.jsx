import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ContactsPage from "@/pages/ContactsPage";

window.queries = [];
const host = document.getElementById("root");
createRoot(host).render(<MemoryRouter><ContactsPage /></MemoryRouter>);

// Give the 300 ms search debounce time to fire on the virtual clock.
const settle = () => new Promise(resolve => setTimeout(resolve, 500));
async function check() {
  await settle();
  const input = host.querySelector('input[type="text"]');
  // computedRole/computedName need --enable-blink-features=ComputedAccessibilityInfo.
  if (!("computedName" in input)) throw Error("Computed accessibility info unavailable");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  for (const value of ["", "Bình", ""]) {
    if (value !== input.value) {
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    }
    if (!input.isConnected || input.computedRole !== "textbox") {
      throw Error("Wrong accessible role: " + input.computedRole);
    }
    if (input.computedName !== "Tìm liên hệ theo tên hoặc số điện thoại") {
      throw Error("Wrong accessible name: " + input.computedName);
    }
    if (input.value !== value || window.queries.at(-1) !== value) throw Error("Wrong search query");
    if (!host.textContent.includes("Bình") || host.textContent.includes("An") !== !value) {
      throw Error("Wrong results");
    }
  }
  host.dataset.result = "passed";
}
check().catch(error => { host.dataset.result = error.message; });
