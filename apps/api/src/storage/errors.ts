// What a storage call can fail with, as the rest of the API sees it. Nothing
// here carries a key, a URL or a credential: these reach logs and replies.

/** The bucket did not answer in time, refused, or the breaker or the cap stopped the call. */
export class StorageUnavailable extends Error {
  override name = 'StorageUnavailable';
  /** 'breaker_open' | 'busy' | 'timeout' | 'error' | 'off' */
  readonly reason: string;
  constructor(reason: string, message = `storage unavailable: ${reason}`) {
    super(message);
    this.reason = reason;
  }
}

/** The bucket answered: there is no such object. A valid answer, not a failure. */
export class StorageNotFound extends Error {
  override name = 'StorageNotFound';
  constructor() {
    super('no such object');
  }
}
