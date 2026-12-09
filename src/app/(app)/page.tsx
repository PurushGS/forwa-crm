import { HomeRedirect } from "@/components/crm/home-redirect";

// App pages render from client-side data behind the session-aware shell; see (app)/layout.tsx.
export const instant = false;

export default function Home() {
  return <HomeRedirect />;
}
