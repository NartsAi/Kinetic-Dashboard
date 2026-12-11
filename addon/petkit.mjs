// Registry labels and domains for the Purobot Ultra (T6), from homeassistant_petkit.
export const PET_FIELDS = {
  status: ['sensor', 'State', 'litter_state'],
  online: ['sensor', 'Device status', 'device_status'],
  occupied: ['binary_sensor', 'Toilet occupied', 'toilet_occupied'],
  visit: ['image', 'Last toileting event', 'last_toileting_event'],
  visitEvent: ['image', 'Last visit event', 'last_visit_event'],
  cat: ['sensor', 'Last used by', 'last_used_by'],
  litter: ['sensor', 'Litter level', 'litter_level'],
  waste: ['binary_sensor', 'Wastebin filled', 'waste_bin'],
  bags: ['sensor', 'Garbage bag box', 'garbage_bag_box_state'],
  uses: ['sensor', 'Times used', 'times_used'],
  scoop: ['button', 'Scoop', 'start_scoop'],
  pause: ['button', 'Action : Pause', 'action_pause'],
  resume: ['button', 'Action : Continue', 'action_continue'],
  light: ['light|switch', 'Light', 'light'],
  privacy: ['switch', 'Privacy mode', 'privacy_mode'],
  power: ['switch', 'Power', 'power'],
  autoClean: ['switch', 'Auto clean', 'auto_clean'],
  delay: ['number', 'Cleaning delay', 'cleaning_delay'],
  childLock: ['switch', 'Child lock', 'child_lock'],
  dnd: ['switch', 'Do not disturb', 'do_not_disturb'],
};

export function validatePetMapping(pets) {
  if (pets == null) return;
  if (typeof pets !== 'object' || Array.isArray(pets) ||
      (pets.name != null && typeof pets.name !== 'string') ||
      !pets.entities || typeof pets.entities !== 'object' || Array.isArray(pets.entities))
    throw new Error('Pets requires an entity mapping and an optional device name.');
  for (const [key, [domains, label]] of Object.entries(PET_FIELDS)) {
    const id = pets.entities[key];
    if (id != null && id !== '' && (typeof id !== 'string' || !new RegExp('^(' + domains + ')\\.[a-z0-9_]+$').test(id)))
      throw new Error(label + ' requires a ' + domains.replace('|', ' or ') + ' entity ID.');
  }
}

export function discoverPetMapping(inventory, deviceId) {
  const device = (inventory.devices || []).find(d => d.id === deviceId);
  const active = new Set(inventory.states.map(s => s.entity_id));
  const entities = (inventory.entities || []).filter(e => e.platform === 'petkit' && e.device_id === deviceId &&
    !e.disabled_by && active.has(e.entity_id));
  return Object.fromEntries(Object.entries(PET_FIELDS).flatMap(([key, [domains, label, translation]]) => {
    const matches = entities.filter(e => domains.split('|').includes(e.entity_id.split('.')[0]) &&
      (e.translation_key === translation || e.original_name === label ||
        e.original_name === device?.name + ' ' + label));
    return matches.length === 1 ? [[key, matches[0].entity_id]] : [];
  }));
}
