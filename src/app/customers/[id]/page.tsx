import { notFound } from "next/navigation";
import Link from "next/link";
import { getCustomer, getCustomerStats } from "@/lib/customers";
import { listRacketsForCustomer } from "@/lib/rackets";
import { listJobsForCustomer } from "@/lib/jobs";
import { listSalesForCustomer } from "@/lib/sales";
import { Card } from "@/components/ds/card";
import { Button } from "@/components/ds/button";
import { Badge } from "@/components/ds/badge";
import { IconButton } from "@/components/ds/icon-button";
import { SpecList, type SpecListItem } from "@/components/ds/spec-list";
import { Avatar } from "@/components/ds/avatar";
import { CustomerProfileTabs } from "@/components/customers/customer-profile-tabs";
import { AddRacketButton } from "@/components/customers/add-racket-button";
import { ArchiveCustomerButton } from "@/components/customers/archive-customer-button";
import { DeleteCustomerButton } from "@/components/customers/delete-customer-button";
import { formatCents, formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function CustomerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const customer = await getCustomer(id);
  if (!customer) notFound();

  const [stats, rackets, jobs, sales] = await Promise.all([getCustomerStats(id), listRacketsForCustomer(id, true), listJobsForCustomer(id), listSalesForCustomer(id)]);

  const items: SpecListItem[] = [
    { label: "Phone", value: customer.phone },
    { label: "Email", value: customer.email ?? "—" },
    { label: "Notes", value: customer.notes ?? "—" },
    { label: "Date joined", value: formatDate(customer.createdAt) },
    { label: "Last visit", value: formatDate(stats.lastVisit) },
    { label: "Lifetime spend", value: <span className="num">{formatCents(stats.lifetimeSpendCents)}</span> },
    { label: "String jobs", value: <span className="num">{stats.jobCount}</span> },
  ];

  return (
    <div className="ph-wrap" style={{ maxWidth: 960 }}>
      <div className="profile-head">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Avatar name={customer.name} seed={customer.id} size={48} />
          <div>
            <div className="profile-id num">{customer.code}</div>
            <h2 className="profile-name">
              {customer.name}
              {customer.archivedAt ? (
                <span style={{ marginLeft: 10 }}>
                  <Badge tone="neutral">Archived</Badge>
                </span>
              ) : null}
            </h2>
          </div>
        </div>
        <div className="profile-actions">
          <AddRacketButton customerId={customer.id} />
          <Link href={`/jobs/new?customerId=${customer.id}`}>
            <Button size="sm" variant="secondary">
              New string job
            </Button>
          </Link>
          <Link href={`/pos?customerId=${customer.id}`}>
            <Button size="sm" variant="secondary">
              New sale
            </Button>
          </Link>
          <Link href={`/customers/${customer.id}/edit`}>
            <IconButton icon="pencil" label="Edit customer" variant="outline" size="sm" />
          </Link>
          <ArchiveCustomerButton customerId={customer.id} archived={!!customer.archivedAt} />
          <DeleteCustomerButton customerId={customer.id} />
        </div>
      </div>

      <div className="profile-grid" style={{ marginTop: 20 }}>
        <Card padding="20px 24px">
          <div className="lab" style={{ marginBottom: 8 }}>
            Contact
          </div>
          <SpecList dense items={items} />
        </Card>

        <CustomerProfileTabs customerId={customer.id} rackets={rackets} jobs={jobs} sales={sales} />
      </div>
    </div>
  );
}
