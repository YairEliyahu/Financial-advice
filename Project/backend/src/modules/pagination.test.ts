import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, pageWindow, paginationQuerySchema } from './pagination.js';

describe('pagination window', () => {
  it('defaults to the first page of 25', () => {
    expect(pageWindow({})).toEqual({ limit: DEFAULT_PAGE_LIMIT, offset: 0, page: 1, pageSize: DEFAULT_PAGE_LIMIT });
  });

  it('turns a page number into an offset', () => {
    expect(pageWindow({ page: 3, pageSize: 25 })).toEqual({ limit: 25, offset: 50, page: 3, pageSize: 25 });
  });

  it('accepts limit and offset directly', () => {
    expect(pageWindow({ limit: 10, offset: 20 })).toEqual({ limit: 10, offset: 20, page: 3, pageSize: 10 });
  });

  it('rejects a page size above 100, zero, and a negative offset', () => {
    expect(paginationQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ pageSize: String(MAX_PAGE_LIMIT), page: '2' }).success).toBe(true);
  });
});
