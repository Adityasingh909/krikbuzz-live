class AppError extends Error {
  /**
   * Application-level HTTP error with status code and optional validation details.
   */
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    if (details) {
      this.details = details;
    }
  }
}

module.exports = AppError;
