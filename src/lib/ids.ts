/** The pattern of a uuid, as the backend's ids are written. */
export const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const ONE = new RegExp(`^${UUID}$`, 'i');

/** Whether `id`, which can come from a link, can be the id of a row. */
export const isUuid = (id: unknown): id is string => typeof id === 'string' && ONE.test(id);
