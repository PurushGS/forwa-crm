import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in · Forwa CRM" };

export default function LoginPage() {
  return (
    <div className="flex min-h-full items-center justify-center bg-bg px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex size-10 items-center justify-center rounded-xl bg-accent text-lg font-bold text-accent-fg shadow-card">F</div>
          <h1 className="text-xl font-semibold tracking-tight">Sign in to Forwa</h1>
          <p className="mt-1 text-[13px] text-fg-muted">Your sales and marketing workspace</p>
        </div>
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}
