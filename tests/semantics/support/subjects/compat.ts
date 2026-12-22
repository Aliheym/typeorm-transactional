import * as compatApi from '../../../../src/compat';
import { type ReleasedApi, subjectOver0xApi } from './0.x-api';

compatApi.initializeTransactionalContext();

const everyReleasedExport: Record<keyof ReleasedApi, unknown> = compatApi;

export const subject = subjectOver0xApi('compat', everyReleasedExport as ReleasedApi);
