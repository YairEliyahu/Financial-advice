export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}

/** A new deal tried to create a client whose ID number is already in this tenant. */
export class DuplicateIdNumberError extends DomainError {
  readonly existingClient: { id: string; fullName: string };

  constructor(existingClient: { id: string; fullName: string }) {
    super('DUPLICATE_ID_NUMBER', 'כבר קיים לקוח עם תעודת זהות זו');
    this.name = 'DuplicateIdNumberError';
    this.existingClient = existingClient;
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
