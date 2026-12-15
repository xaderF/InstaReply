import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "./client";
import { queryKeys } from "./keys";
import type { ContactListResponse, ContactSegment } from "./types";

export const CONTACTS_PAGE_SIZE = 50;

/** Every contact, searched and filtered on the server, a page at a time. */
export function useContacts(search: string, segment: ContactSegment | "") {
  return useInfiniteQuery({
    queryKey: queryKeys.contacts(search, segment),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(CONTACTS_PAGE_SIZE) });
      if (search) params.set("search", search);
      if (segment) params.set("segment", segment);
      if (pageParam) params.set("cursor", pageParam);
      return api<ContactListResponse>(`/api/contacts?${params}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous
  });
}
