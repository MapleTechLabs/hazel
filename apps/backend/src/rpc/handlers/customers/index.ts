/**
 * Customers RPC handlers. Run in the org's `CustomersObject` (`rpc/routing.ts`); the store, compute
 * and ingest live under `worker/objects/customers/`.
 *
 * - Reads: any member (`customer_members`).
 * - Queue work (signals, notes, owners, tags, personal views): any member.
 * - Settings, rules, shared views, data sources, unmatched records, the demo seed: admins and owners.
 *
 * Mutations answer the `customers:<orgId>` write position; queue and settings changes ask for a
 * compute soon (signals and at-risk MRR follow from them).
 */
export { CustomerAdminRpcLive } from "./admin"
export { CustomerQueueRpcLive } from "./queue"
export { CustomerReadRpcLive } from "./read"
