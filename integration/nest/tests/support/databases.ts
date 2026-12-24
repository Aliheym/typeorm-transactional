import { useDatabase } from '../../../shared/database';

export const useDatabases = () => {
  const main = useDatabase('main');
  const reporting = useDatabase('reporting');

  return {
    main,
    options: { database: main.options, reportingDatabase: reporting.options },
  };
};
