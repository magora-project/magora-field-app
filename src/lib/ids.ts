const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `id`, which can come from a link, can be the id of a row. The backend's are all uuids. */
export const isUuid = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);
