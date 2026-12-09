import type { FieldOption } from "../../db/schema";
import type { ObjectInput } from "./service";

const opts = (...items: (string | [string, string, string?, FieldOption["category"]?])[]): FieldOption[] =>
  items.map((i) => {
    if (typeof i === "string") return { value: i.toLowerCase().replace(/[^a-z0-9]+/g, "_"), label: i };
    const [value, label, color, category] = i;
    return { value, label, ...(color ? { color } : {}), ...(category ? { category } : {}) };
  });

export const PROGRAMS = opts("Data Science", "Product Management", "Digital Marketing", "AI for Business", "Full Stack Development");

/** Default B2C sales template a new workspace starts with. Everything here is editable metadata. */
export const B2C_TEMPLATE: ObjectInput[] = [
  {
    key: "lead",
    label: "Lead",
    pluralLabel: "Leads",
    icon: "user",
    color: "indigo",
    primaryField: "name",
    fields: [
      { key: "name", label: "Name", type: "text", required: true },
      { key: "email", label: "Email", type: "email", isUnique: true },
      { key: "phone", label: "Phone", type: "phone", isUnique: true },
      {
        key: "stage",
        label: "Stage",
        type: "stage",
        config: {
          options: opts(
            ["new", "New", "slate", "open"],
            ["contacted", "Contacted", "blue", "open"],
            ["qualified", "Qualified", "violet", "open"],
            ["follow_up", "Follow-up", "amber", "open"],
            ["call_back", "Call back", "orange", "open"],
            ["non_contact", "Non contact", "zinc", "open"],
            ["won", "Won", "green", "won"],
            ["lost", "Lost", "red", "lost"],
          ),
        },
      },
      { key: "source", label: "Lead Source", type: "select", config: { options: opts("Website", "Referral", "Facebook Ads", "Google Ads", "Instagram", "Webinar", "Partner", "Import") } },
      { key: "program", label: "Program", type: "select", config: { options: PROGRAMS } },
      { key: "priority", label: "Priority", type: "select", config: { options: opts(["hot", "Hot", "red"], ["warm", "Warm", "amber"], ["cold", "Cold", "blue"]) } },
      { key: "city", label: "City", type: "text" },
      { key: "country", label: "Country", type: "text" },
      // Follow-up, disposition, lost-reason and consent fields come from sales/setup.ts (system fields).
      { key: "deal_value", label: "Deal Value", type: "currency", config: { currency: "INR" } },
      { key: "utm_source", label: "UTM Source", type: "text", showInTable: false },
      { key: "utm_campaign", label: "UTM Campaign", type: "text", showInTable: false },
      { key: "notes", label: "Notes", type: "textarea", showInTable: false },
    ],
  },
  {
    key: "opportunity",
    label: "Opportunity",
    pluralLabel: "Opportunities",
    icon: "target",
    color: "amber",
    fields: [
      { key: "name", label: "Name", type: "text", required: true },
      { key: "lead", label: "Lead", type: "relation", config: { targetObject: "lead" } },
      {
        key: "stage",
        label: "Stage",
        type: "stage",
        config: { options: opts(["discovery", "Discovery", "slate", "open"], ["proposal", "Proposal", "blue", "open"], ["negotiation", "Negotiation", "amber", "open"], ["won", "Won", "green", "won"], ["lost", "Lost", "red", "lost"]) },
      },
      { key: "amount", label: "Amount", type: "currency", config: { currency: "INR" } },
      { key: "program", label: "Program", type: "select", config: { options: PROGRAMS } },
      { key: "close_date", label: "Close Date", type: "date" },
    ],
  },
  {
    key: "payment",
    label: "Payment",
    pluralLabel: "Payments",
    icon: "credit-card",
    color: "green",
    fields: [
      { key: "name", label: "Reference", type: "text", required: true },
      { key: "reference_id", label: "Gateway Reference", type: "text", isUnique: true },
      { key: "lead", label: "Lead", type: "relation", config: { targetObject: "lead" } },
      { key: "amount", label: "Amount", type: "currency", config: { currency: "INR" } },
      { key: "status", label: "Status", type: "select", config: { options: opts(["pending", "Pending", "amber"], ["paid", "Paid", "green"], ["failed", "Failed", "red"], ["refunded", "Refunded", "zinc"]) } },
      { key: "method", label: "Method", type: "select", config: { options: opts("UPI", "Card", "Net Banking", "EMI") } },
      { key: "paid_at", label: "Paid At", type: "datetime" },
    ],
  },
  {
    key: "cohort",
    label: "Cohort",
    pluralLabel: "Cohorts",
    icon: "users",
    color: "pink",
    fields: [
      { key: "name", label: "Name", type: "text", required: true },
      { key: "program", label: "Program", type: "select", config: { options: PROGRAMS } },
      { key: "start_date", label: "Start Date", type: "date" },
      { key: "seats", label: "Seats", type: "number" },
      { key: "status", label: "Status", type: "select", config: { options: opts("Upcoming", "Running", "Completed") } },
    ],
  },
];
