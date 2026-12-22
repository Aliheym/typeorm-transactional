/**
 * What `typeorm-transactional/compat` lets a call do that 1.0 rejects.
 * Each entry allows one behaviour and is called whenever that behaviour is used.
 */
export interface Tolerances {
  caughtFailure?: () => void;
  silentRollback?: () => void;
  isolationMismatch?: () => void;
  lateQuery?: () => void;
}
