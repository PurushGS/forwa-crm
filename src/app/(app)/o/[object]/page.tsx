import { Suspense } from "react";
import { RecordListPage } from "@/components/crm/records/record-list-page";

// App pages render from client-side data behind the session-aware shell; see (app)/layout.tsx.
export const instant = false;

type Params = Promise<{ object: string }>;

async function ObjectRoute({ params }: { params: Params }) {
  const { object } = await params;
  return <RecordListPage key={object} objectKey={object} />;
}

export default function ObjectPage({ params }: { params: Params }) {
  return (
    <Suspense>
      <ObjectRoute params={params} />
    </Suspense>
  );
}
