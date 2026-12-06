/** An error whose `code` is a stable key the UI translates into friendly copy. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'AppError'
  }
}
