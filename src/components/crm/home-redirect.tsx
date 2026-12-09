"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { EmptyState, Spinner } from "@/components/ui";
import { useApp } from "./app-context";

/** `/` lands on the first object's list. */
export function HomeRedirect() {
  const { objects } = useApp();
  const router = useRouter();
  const first = objects[0]?.key;
  useEffect(() => {
    if (first) router.replace(`/o/${first}`);
  }, [first, router]);
  return <div className="flex flex-1 items-center justify-center">{first ? <Spinner /> : <EmptyState title="Loading workspace…" />}</div>;
}
