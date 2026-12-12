export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}

/** One product in a multi-deal save failed. The transaction is rolled back. */
export class BatchItemError extends Error {
  readonly block: number;
  readonly cause: unknown;

  constructor(block: number, cause: unknown) {
    super(`מוצר ${block}`);
    this.name = 'BatchItemError';
    this.block = block;
    this.cause = cause;
  }
}

export class ProductRowsError extends Error {
  readonly rows: Array<{ index: number; message: string }>;

  constructor(rows: Array<{ index: number; message: string }>) {
    super('PRODUCT_ROWS');
    this.name = 'ProductRowsError';
    this.rows = rows;
  }
}
