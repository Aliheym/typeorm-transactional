import { withoutUnset } from '../transaction';

export interface LegacyBehaviour {
  backgroundHooks: boolean;
  commitAfterCaughtFailure: boolean;
  ignoreIsolationMismatch: boolean;
  allowLateWork: boolean;
  assumeDefaultDataSource: boolean;
}

const legacyBehaviour: LegacyBehaviour = {
  backgroundHooks: true,
  commitAfterCaughtFailure: true,
  ignoreIsolationMismatch: true,
  allowLateWork: true,
  assumeDefaultDataSource: true,
};

export const isLegacy = (behaviour: keyof LegacyBehaviour) => legacyBehaviour[behaviour];

export const changeLegacyBehaviour = (changes: Partial<LegacyBehaviour>) => {
  Object.assign(legacyBehaviour, withoutUnset(changes));
};
