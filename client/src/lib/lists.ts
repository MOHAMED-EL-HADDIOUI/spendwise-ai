// Reusable list-fetch pattern for the paginated list contract:
//   input  : { organizationId, ..., limit?, cursor? }
//   output : { items: T[], nextCursor: string | null }
// Views use the tRPC `useInfiniteQuery` hooks with getNextPageParam = nextCursor,
// then flatten pages with the helpers below ("load more" appends pages).

export type PagedResult<T> = { items: T[]; nextCursor: string | null };

type PagedData<T> = { pages: Array<PagedResult<T>> } | undefined;

/** Flatten all loaded pages into a single item array. */
export function flattenPages<T>(data: PagedData<T>): T[] {
  return data?.pages.flatMap(page => page.items) ?? [];
}

/** Cursor of the last loaded page (null when there is no further page). */
export function lastCursor<T>(data: PagedData<T>): string | null {
  const pages = data?.pages;
  if (!pages || pages.length === 0) return null;
  return pages[pages.length - 1]?.nextCursor ?? null;
}

/** Defensive normalizer: accept the paged contract or a legacy bare array. */
export function toPaged<T>(data: unknown): PagedResult<T> {
  if (Array.isArray(data)) return { items: data as T[], nextCursor: null };
  if (data && typeof data === "object" && "items" in data) {
    const page = data as { items?: unknown; nextCursor?: unknown };
    return {
      items: Array.isArray(page.items) ? (page.items as T[]) : [],
      nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : null,
    };
  }
  return { items: [], nextCursor: null };
}

/** Default page size used by all list views. */
export const PAGE_SIZE = 25;

/** Standard getNextPageParam callback for useInfiniteQuery. */
export const nextPageParam = <T,>(lastPage: PagedResult<T>): string | undefined =>
  lastPage.nextCursor ?? undefined;
