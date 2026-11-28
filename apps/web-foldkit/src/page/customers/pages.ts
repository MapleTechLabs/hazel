import * as CustomerDetail from "./detail"
import * as CustomersList from "./list"

/** The Customers area's pages: their own chunk, loaded with the first Customers route (`../registry.ts`). */
export const pages = [
	CustomersList.page,
	CustomerDetail.page,
]
