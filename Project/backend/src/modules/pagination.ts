import { z } from 'zod';

export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;

const pageNumber = z.coerce.number().int();

export const paginationQuerySchema = z.object({
  limit: pageNumber.min(1).max(MAX_PAGE_LIMIT).optional(),
  offset: pageNumber.min(0).max(1_000_000).optional(),
  page: pageNumber.min(1).max(1_000_000).optional(),
  pageSize: pageNumber.min(1).max(MAX_PAGE_LIMIT).optional(),
});

export interface PageWindow {
  limit: number;
  offset: number;
  page: number;
  pageSize: number;
}

export function pageWindow(input: z.infer<typeof paginationQuerySchema> = {}): PageWindow {
  const offsetMode = (input.limit != null || input.offset != null) && input.page == null && input.pageSize == null;
  if (offsetMode) {
    const limit = input.limit ?? DEFAULT_PAGE_LIMIT;
    const offset = input.offset ?? 0;
    return { limit, offset, pageSize: limit, page: Math.floor(offset / limit) + 1 };
  }
  const pageSize = input.pageSize ?? input.limit ?? DEFAULT_PAGE_LIMIT;
  const page = input.page ?? 1;
  return { limit: pageSize, offset: (page - 1) * pageSize, page, pageSize };
}

export function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function readQueryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

export function parsePagination(query: { limit?: unknown; offset?: unknown; page?: unknown; pageSize?: unknown }):
  | { ok: true; window: PageWindow }
  | { ok: false } {
  const parsed = paginationQuerySchema.safeParse({
    limit: readQueryValue(query.limit),
    offset: readQueryValue(query.offset),
    page: readQueryValue(query.page),
    pageSize: readQueryValue(query.pageSize),
  });
  if (!parsed.success) return { ok: false };
  return { ok: true, window: pageWindow(parsed.data) };
}
