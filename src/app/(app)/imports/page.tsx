import { Suspense } from "react";
import { Upload } from "lucide-react";
import { ImportHistory } from "@/components/crm/imports/import-history";
import { ImportWizard } from "@/components/crm/imports/import-wizard";
import { PageHeader } from "@/components/ui";

// App pages render from client-side data behind the session-aware shell; see (app)/layout.tsx.
export const instant = false;

type SearchParams = Promise<{ object?: string }>;

async function Wizard({ searchParams }: { searchParams: SearchParams }) {
  const { object } = await searchParams;
  return <ImportWizard initialObject={object} />;
}

export default function ImportsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <PageHeader title="Imports" icon={<Upload className="size-4 text-fg-muted" />} />
      <div className="scrollbar-thin flex-1 overflow-y-auto bg-bg">
        <div className="mx-auto max-w-4xl space-y-5 px-5 py-6">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Bring your data in</h2>
            <p className="mt-0.5 text-[13px] text-fg-muted">Move off spreadsheets in one step. Existing records are matched on unique fields, so re-running an import is safe.</p>
          </div>
          <Suspense>
            <Wizard searchParams={searchParams} />
          </Suspense>
          <ImportHistory />
        </div>
      </div>
    </>
  );
}
