export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DomainError';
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
