import { Suspense } from "react";
import { RecordPage } from "@/components/crm/record/record-page";

// App pages render from client-side data behind the session-aware shell; see (app)/layout.tsx.
export const instant = false;

type Params = Promise<{ object: string; id: string }>;

async function RecordRoute({ params }: { params: Params }) {
  const { object, id } = await params;
  return <RecordPage key={`${object}:${id}`} objectKey={object} id={id} />;
}

export default function RecordPageRoute({ params }: { params: Params }) {
  return (
    <Suspense>
      <RecordRoute params={params} />
    </Suspense>
  );
}
