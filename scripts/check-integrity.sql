-- Read-only integrity checks (SELECT only). Every query must return 0 rows/0.
SELECT 'invoice total differs from its lines' AS check, count(*) AS problems FROM "Invoice" i
  WHERE i.total <> (SELECT coalesce(sum(l.amount), 0) FROM "InvoiceLine" l WHERE l."invoiceId" = i.id)
UNION ALL SELECT 'payment over-allocated', count(*) FROM "Payment" p
  WHERE (SELECT coalesce(sum(a.amount), 0) FROM "PaymentAllocation" a WHERE a."paymentId" = p.id AND a."reversedAt" IS NULL) > p.amount
UNION ALL SELECT 'invoice paid/credited beyond its total', count(*) FROM "Invoice" i
  WHERE (SELECT coalesce(sum(a.amount), 0) FROM "PaymentAllocation" a WHERE a."invoiceId" = i.id AND a."reversedAt" IS NULL)
      + (SELECT coalesce(sum(c.amount), 0) FROM "CreditNote" c WHERE c."invoiceId" = i.id) > i.total
UNION ALL SELECT 'active allocation on a payment that is not verified', count(*) FROM "PaymentAllocation" a JOIN "Payment" p ON p.id = a."paymentId"
  WHERE a."reversedAt" IS NULL AND p.status <> 'VERIFIED'
UNION ALL SELECT 'allocation to a draft invoice', count(*) FROM "PaymentAllocation" a JOIN "Invoice" i ON i.id = a."invoiceId" WHERE i.status <> 'ISSUED'
UNION ALL SELECT 'allocation across different accounts', count(*) FROM "PaymentAllocation" a JOIN "Payment" p ON p.id = a."paymentId" JOIN "Invoice" i ON i.id = a."invoiceId" WHERE p."partyId" <> i."partyId"
UNION ALL SELECT 'verified payment without receipt number', count(*) FROM "Payment" WHERE status IN ('VERIFIED', 'REVERSED') AND "receiptNumber" IS NULL
UNION ALL SELECT 'issued invoice without number or issue date', count(*) FROM "Invoice" WHERE status = 'ISSUED' AND (number IS NULL OR "issueDate" IS NULL)
UNION ALL SELECT 'invoice unit/account differs from its agreement', count(*) FROM "Invoice" i JOIN "Agreement" g ON g.id = i."agreementId" WHERE i."unitId" <> g."unitId" OR i."partyId" <> g."partyId"
UNION ALL SELECT 'rent on an ownership or management agreement', count(*) FROM "Agreement" WHERE type <> 'RENTAL' AND "rentAmount" IS NOT NULL
UNION ALL SELECT 'management fee outside a management agreement', count(*) FROM "Agreement" WHERE type <> 'MANAGEMENT' AND "managementFeeAmount" IS NOT NULL
UNION ALL SELECT 'RENT line from a non-rental agreement', count(*) FROM "InvoiceLine" l JOIN "Invoice" i ON i.id = l."invoiceId" JOIN "Agreement" g ON g.id = i."agreementId" WHERE l.category = 'RENT' AND g.type <> 'RENTAL'
UNION ALL SELECT 'MANAGEMENT_FEE line from a non-management agreement', count(*) FROM "InvoiceLine" l JOIN "Invoice" i ON i.id = l."invoiceId" JOIN "Agreement" g ON g.id = i."agreementId" WHERE l.category = 'MANAGEMENT_FEE' AND g.type <> 'MANAGEMENT'
UNION ALL SELECT 'management agreement without an ownership record', count(*) FROM "Agreement" m WHERE m.type = 'MANAGEMENT' AND m.status <> 'CANCELLED'
  AND NOT EXISTS (SELECT 1 FROM "Agreement" o WHERE o.type = 'OWNERSHIP' AND o.status <> 'CANCELLED' AND o."unitId" = m."unitId" AND o."partyId" = m."partyId" AND o."startDate" <= m."startDate")
UNION ALL SELECT 'recurring charge billed twice in one month', count(*) FROM (SELECT i."agreementId", i."periodStart", l."sourceType", l."sourceId" FROM "InvoiceLine" l JOIN "Invoice" i ON i.id = l."invoiceId" WHERE i.kind = 'RECURRING' GROUP BY 1, 2, 3, 4 HAVING count(*) > 1) d
UNION ALL SELECT 'recurring invoice line without its billed-charge record', count(*) FROM "InvoiceLine" l JOIN "Invoice" i ON i.id = l."invoiceId" WHERE i.kind = 'RECURRING'
  AND NOT EXISTS (SELECT 1 FROM "BilledCharge" b WHERE b."invoiceId" = i.id AND b."sourceType" = l."sourceType" AND b."sourceId" = l."sourceId" AND b.amount = l.amount AND b.category = l.category)
-- A manual invoice's Rent line (billing month required, 2026-11) records its month as agreement rent, so the
-- month can never be billed twice; its line itself is a manual line. That case is consistent when the manual
-- invoice has exactly one Rent line of the same amount (audit 2026-11-26, FSA-02); anything else still counts.
UNION ALL SELECT 'billed-charge record without its invoice line', count(*) FROM "BilledCharge" b JOIN "Invoice" i ON i.id = b."invoiceId"
  WHERE i."agreementId" IS DISTINCT FROM b."agreementId" OR i."periodStart" IS DISTINCT FROM b."periodStart"
  OR NOT (
    EXISTS (SELECT 1 FROM "InvoiceLine" l WHERE l."invoiceId" = i.id AND l."sourceType" = b."sourceType" AND l."sourceId" = b."sourceId")
    OR (i.kind = 'MANUAL' AND b."sourceType" = 'AGREEMENT_RENT' AND b.category = 'RENT'
        AND (SELECT count(*) FROM "InvoiceLine" l WHERE l."invoiceId" = i.id AND l.category = 'RENT') = 1
        AND EXISTS (SELECT 1 FROM "InvoiceLine" l WHERE l."invoiceId" = i.id AND l.category = 'RENT' AND l.amount = b.amount))
  )
UNION ALL SELECT 'agreement or charge on an archived account', count(*) FROM "Agreement" g JOIN "Party" p ON p.id = g."partyId" WHERE p."archivedAt" IS NOT NULL AND g."createdAt" > p."archivedAt"
UNION ALL SELECT 'attached document whose record is missing', count(*) FROM "Document" d WHERE d."ownerType" IS NOT NULL AND NOT (
     (d."ownerType" = 'PARTY' AND (EXISTS (SELECT 1 FROM "Party" x WHERE x.id = d."ownerId") OR EXISTS (SELECT 1 FROM "AuditEvent" e WHERE e."entityId" = d."ownerId" AND e.action = 'account.delete')))
  OR (d."ownerType" = 'AGREEMENT' AND EXISTS (SELECT 1 FROM "Agreement" x WHERE x.id = d."ownerId"))
  OR (d."ownerType" = 'UNIT' AND EXISTS (SELECT 1 FROM "Unit" x WHERE x.id = d."ownerId"))
  OR (d."ownerType" = 'PAYMENT' AND EXISTS (SELECT 1 FROM "Payment" x WHERE x.id = d."ownerId"))
  OR (d."ownerType" = 'EXPENSE' AND EXISTS (SELECT 1 FROM "Expense" x WHERE x.id = d."ownerId"))
  OR (d."ownerType" = 'WORK_ORDER' AND EXISTS (SELECT 1 FROM "WorkOrder" x WHERE x.id = d."ownerId"))
  OR (d."ownerType" = 'STAFF_MEMBER' AND EXISTS (SELECT 1 FROM "StaffMember" x WHERE x.id = d."ownerId"))
  OR (d."ownerType" = 'MOVE_OUT' AND EXISTS (SELECT 1 FROM "MoveOut" x WHERE x.id = d."ownerId")))
-- Move-out documents (2026-11-23): only the move-out categories (src/server/services/documents.ts, OWNER_RULES.MOVE_OUT);
-- and a cancelled move-out is kept as it was, so nothing is attached to it or removed from it after it was cancelled
-- (a finalised move-out may still receive documents, e.g. a signed settlement).
UNION ALL SELECT 'move-out document with a category not used for move-outs', count(*) FROM "Document" d
  WHERE d."ownerType" = 'MOVE_OUT' AND d.category NOT IN ('MOVE_OUT_NOTICE', 'CORRESPONDENCE', 'INSPECTION_REPORT', 'INSPECTION_PHOTO', 'METER_EVIDENCE', 'HANDOVER_REPORT', 'KEY_HANDOVER', 'DAMAGE_EVIDENCE', 'FINANCIAL_SETTLEMENT', 'OTHER')
UNION ALL SELECT 'document attached to or removed from a cancelled move-out after it was cancelled', count(*) FROM "Document" d
  JOIN "MoveOut" m ON d."ownerType" = 'MOVE_OUT' AND m.id = d."ownerId"
  WHERE m.status = 'CANCELLED' AND (d."attachedAt" > m."cancelledAt" OR d."removedAt" > m."cancelledAt")
-- A retired unit has no agreement in force or starting later (retirement refuses it; agreements are not added to it).
UNION ALL SELECT 'agreement in force or starting later on a retired unit', count(*) FROM "Agreement" a
  JOIN "Unit" u ON u.id = a."unitId"
  WHERE NOT u."isActive" AND a.status <> 'CANCELLED' AND (a."endDate" IS NULL OR a."endDate" >= (now() AT TIME ZONE 'Africa/Nairobi')::date)
UNION ALL SELECT 'paid expense that was never approved', count(*) FROM "Expense" WHERE status = 'PAID' AND "decidedById" IS NULL
-- Multi-property (migration 20261125200000): every record stays inside one property; the triggers enforce it,
-- these checks prove it for the data as stored (including rows written before the triggers existed).
UNION ALL SELECT 'agreement in another property than its unit', count(*) FROM "Agreement" a JOIN "Unit" u ON u.id = a."unitId" WHERE a."buildingId" <> u."buildingId"
UNION ALL SELECT 'invoice in another property than its unit or agreement', count(*) FROM "Invoice" i JOIN "Unit" u ON u.id = i."unitId" LEFT JOIN "Agreement" a ON a.id = i."agreementId"
  WHERE i."buildingId" <> u."buildingId" OR (a.id IS NOT NULL AND a."buildingId" <> i."buildingId")
UNION ALL SELECT 'payment allocated to an invoice of another property', count(*) FROM "PaymentAllocation" pa JOIN "Payment" p ON p.id = pa."paymentId" JOIN "Invoice" i ON i.id = pa."invoiceId" WHERE p."buildingId" <> i."buildingId"
UNION ALL SELECT 'work order in another property than its unit or move-out', count(*) FROM "WorkOrder" w LEFT JOIN "Unit" u ON u.id = w."unitId" LEFT JOIN "MoveOut" m ON m.id = w."moveOutId" LEFT JOIN "Unit" mu ON mu.id = m."unitId"
  WHERE (u.id IS NOT NULL AND u."buildingId" <> w."buildingId") OR (mu.id IS NOT NULL AND mu."buildingId" <> w."buildingId")
UNION ALL SELECT 'expense in another property than its work order or staff member', count(*) FROM "Expense" e LEFT JOIN "WorkOrder" w ON w.id = e."workOrderId" LEFT JOIN "StaffMember" s ON s.id = e."staffMemberId"
  WHERE (w.id IS NOT NULL AND w."buildingId" IS DISTINCT FROM e."buildingId") OR (s.id IS NOT NULL AND s."buildingId" IS DISTINCT FROM e."buildingId")
UNION ALL SELECT 'staff task in another property than its staff member', count(*) FROM "StaffTask" t JOIN "StaffMember" s ON s.id = t."staffMemberId" WHERE t."buildingId" IS DISTINCT FROM s."buildingId"
UNION ALL SELECT 'unit in a block of another property', count(*) FROM "Unit" u JOIN "Block" b ON b.id = u."blockId" WHERE b."buildingId" <> u."buildingId"
UNION ALL SELECT 'expense allocation on a property expense', count(*) FROM "ExpenseAllocation" x JOIN "Expense" e ON e.id = x."expenseId" WHERE e."buildingId" IS NOT NULL
UNION ALL SELECT 'shared organization expense whose shares do not add up to its amount', count(*) FROM (
  SELECT e.id FROM "Expense" e JOIN "ExpenseAllocation" x ON x."expenseId" = e.id GROUP BY e.id, e.amount HAVING sum(x.amount) <> e.amount) bad
UNION ALL SELECT 'salary expense without a property', count(*) FROM "Expense" WHERE category = 'SALARIES' AND "buildingId" IS NULL;
