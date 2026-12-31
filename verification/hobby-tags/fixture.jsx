import { createRoot } from "react-dom/client";
import ContactForm from "@/components/contacts/ContactForm";

const contact = { fullName: "Demo", hobbies: ["Đọc sách", "Cà phê", "Vẽ"] };
createRoot(document.getElementById("root")).render(
  <ContactForm initial={contact} onSubmit={async () => {}} />
);
