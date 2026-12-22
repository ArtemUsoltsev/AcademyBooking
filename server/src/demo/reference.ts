// Довідкові дані прототипу: зали, обладнання, служби, бізнеси, вигадані персони (docs/12-data-model.md, розділ 7).
// Імена персон вигадані й не збігаються з учасниками стенду; адреси — у зарезервованому домені example.com.
import { readFileSync } from 'node:fs';
import { json, type Db } from '../db/db.ts';
import { kyiv, kyivDate, nowIso, WorkCalendar } from '../domain/time.ts';

const halls = JSON.parse(readFileSync(new URL('../../../data/halls.json', import.meta.url), 'utf8')) as {
  name: string; name_uk: string; description: string; images: string[]; area_m2: number; capacity: number;
}[];

// зал з halls.json → код, назва в інтерфейсі, поверх, порядок, розстановки (тип: місткість), стандартна розстановка
const ROOMS: Record<string, { id: string; code: string; name: string; floor: number; order: number; layouts: Record<string, number>; def: string; maxParallel?: number; buffer0?: boolean }> = {
  'Big-idea': { id: 'room-218', code: '218', name: 'Big Idea', floor: 2, order: 10, layouts: { theater: 230, classroom: 120, islands: 140, banquet: 150, cocktail: 230 }, def: 'theater' },
  Unity: { id: 'room-unity', code: 'unity', name: 'Unity', floor: 2, order: 20, layouts: { theater: 110, classroom: 60, islands: 72, u_shape: 36, banquet: 70 }, def: 'islands' },
  Excellence: { id: 'room-excellence', code: 'excellence', name: 'Excellence', floor: 2, order: 30, layouts: { theater: 60, classroom: 40, u_shape: 24, islands: 36 }, def: 'classroom' },
  Openness: { id: 'room-openness', code: 'openness', name: 'Openness', floor: 2, order: 40, layouts: { theater: 52, classroom: 30, u_shape: 20, islands: 30 }, def: 'classroom' },
  Professionalism: { id: 'room-professionalism', code: 'professionalism', name: 'Professionalism', floor: 2, order: 50, layouts: { boardroom: 16, classroom: 20, theater: 25, u_shape: 14 }, def: 'boardroom' },
  Cinema: { id: 'room-cinema', code: 'cinema', name: 'Cinema', floor: 2, order: 60, layouts: { theater: 70 }, def: 'theater' },
  Coworking: { id: 'room-coworking', code: 'coworking', name: 'Coworking', floor: 1, order: 70, layouts: { islands: 32, classroom: 24 }, def: 'islands' },
  'Coffee-point': { id: 'room-zen', code: 'zen', name: 'Дзен-сад', floor: 1, order: 80, layouts: { banquet: 80, cocktail: 80 }, def: 'banquet', maxParallel: 3, buffer0: true },
  Terrace: { id: 'room-terrace', code: 'terrace', name: 'Тераса', floor: 1, order: 90, layouts: { cocktail: 100, banquet: 60 }, def: 'cocktail' },
  'Relax Zone': { id: 'room-relax', code: 'relax', name: 'Relax Zone', floor: 2, order: 100, layouts: { cocktail: 150, islands: 60 }, def: 'cocktail' },
};

export const ROOM_IDS = Object.fromEntries(Object.values(ROOMS).map((r) => [r.code, r.id])) as Record<string, string>;
export const SECTION_IDS = ['room-218-1', 'room-218-2', 'room-218-3'];
/** Unity ділиться на дві половини [П-45] */
export const UNITY_PARTS = ['room-unity-1', 'room-unity-2'];

const EQUIPMENT_TYPES = [
  { id: 'eq-projector', name: 'Проєктор', category: 'av', is_critical: 1, is_portable: 0 },
  { id: 'eq-panel', name: 'Інтерактивна панель', category: 'av', is_critical: 1, is_portable: 0 },
  { id: 'eq-sound', name: 'Звукова система', category: 'av', is_critical: 1, is_portable: 0 },
  { id: 'eq-mic', name: 'Радіомікрофон', category: 'av', is_critical: 0, is_portable: 1 },
  { id: 'eq-vcs', name: 'Відеоконференцзв\'язок', category: 'it', is_critical: 0, is_portable: 0 },
  { id: 'eq-laptop', name: 'Ноутбук', category: 'it', is_critical: 0, is_portable: 1 },
  { id: 'eq-clicker', name: 'Пульт для слайдів', category: 'av', is_critical: 0, is_portable: 1 },
  { id: 'eq-flipchart', name: 'Фліпчарт', category: 'furniture', is_critical: 0, is_portable: 1 },
];
const ROOM_EQUIPMENT: Record<string, string[]> = {
  'room-218': ['eq-projector', 'eq-projector', 'eq-projector', 'eq-sound', 'eq-mic', 'eq-mic', 'eq-vcs'],
  'room-unity': ['eq-projector', 'eq-sound', 'eq-mic', 'eq-flipchart'],
  'room-excellence': ['eq-projector', 'eq-sound', 'eq-mic', 'eq-flipchart'],
  'room-openness': ['eq-panel', 'eq-vcs', 'eq-flipchart'],
  'room-professionalism': ['eq-panel', 'eq-vcs'],
  'room-cinema': ['eq-projector', 'eq-sound', 'eq-mic'],
  'room-coworking': ['eq-panel'],
  'room-zen': ['eq-sound', 'eq-mic'],
  'room-relax': ['eq-sound'],
};

export const SERVICE_TYPES = [
  { id: 'st-tech', code: 'tech', name: 'Техніка', lead: 2, sla: 8, auto: 1 },
  { id: 'st-furniture', code: 'furniture', name: 'Розстановка меблів', lead: 1, sla: 8, auto: 1 },
  { id: 'st-catering', code: 'catering', name: 'Кейтеринг', lead: 3, sla: 8, auto: 1 },
  { id: 'st-stationery', code: 'stationery', name: 'Канцелярія', lead: 2, sla: 8, auto: 1 },
  { id: 'st-cleaning', code: 'cleaning', name: 'Прибирання', lead: 0, sla: 4, auto: 1 },
  { id: 'st-security', code: 'security', name: 'Охорона і пропуски', lead: 1, sla: 8, auto: 1 },
  { id: 'st-after-hours', code: 'after_hours', name: 'Позаробочий персонал', lead: 0, sla: 8, auto: 0 },
];
// позиції: тип, назва, одиниця, мін. строк / змінити до / безкоштовне скасування (робочі дні), лише для залів
const SERVICE_ITEMS: [string, string, string, string, number, number, number, string[] | null, number][] = [
  ['si-coffee', 'st-catering', 'Кава-пауза стандарт', 'per_person', 2, 2, 2, null, 1],
  ['si-coffee-plus', 'st-catering', 'Кава-пауза розширена', 'per_person', 3, 3, 3, null, 1],
  ['si-lunch', 'st-catering', 'Обід бізнес', 'per_person', 5, 3, 3, null, 1],
  ['si-buffet', 'st-catering', 'Фуршет', 'per_person', 5, 5, 5, null, 1],
  ['si-water', 'st-catering', 'Вода в залі', 'per_item', 1, 1, 1, null, 1],
  // канцтовари — каталог, адміністратор веде його в «Налаштуваннях»
  ['si-flip-sheets', 'st-stationery', 'Аркуші для фліпчарту', 'per_item', 1, 1, 1, null, 1],
  ['si-flip-markers', 'st-stationery', 'Маркери для фліпчарту', 'per_item', 1, 1, 1, null, 1],
  ['si-a4', 'st-stationery', 'Папір А4', 'per_item', 1, 1, 1, null, 1],
  ['si-markers', 'st-stationery', 'Маркери кольорові', 'per_item', 1, 1, 1, null, 1],
  ['si-pens', 'st-stationery', 'Ручки', 'per_person', 1, 1, 1, null, 1],
  ['si-notepads', 'st-stationery', 'Блокноти', 'per_person', 2, 1, 1, null, 1],
  ['si-stickers', 'st-stationery', 'Стікери', 'per_item', 1, 1, 1, null, 1],
  ['si-badges', 'st-stationery', 'Бейджі', 'per_person', 2, 1, 1, null, 1],
  ['si-tech-support', 'st-tech', 'Технічний супровід заходу', 'per_hour', 2, 1, 1, null, 1],
  ['si-video', 'st-tech', 'Відеозапис', 'fixed', 3, 2, 2, null, 1],
  ['si-tables', 'st-furniture', 'Додаткові столи', 'per_item', 1, 1, 1, null, 1],
  ['si-duty-admin', 'st-after-hours', 'Черговий адміністратор', 'per_hour', 0, 0, 0, null, 0],
  ['si-duty-guard', 'st-after-hours', 'Охоронець на вечір', 'per_hour', 0, 0, 0, null, 0],
  ['si-duty-tech', 'st-after-hours', 'Технік на вечір', 'per_hour', 0, 0, 0, null, 0],
];

export const COMPANIES = [
  // 10 бізнесів групи (список власника, 2026-12-21; назви звірено з dtek.com/our-business). У звітах і фільтрах — короткі назви
  { id: 'co-energo', name: 'ДТЕК Енерго', short: 'Енерго', kind: 'internal' },
  { id: 'co-grids', name: 'ДТЕК Мережі', short: 'Мережі', kind: 'internal' },
  { id: 'co-oilgas', name: 'ДТЕК Нафтогаз', short: 'Нафтогаз', kind: 'internal' },
  { id: 'co-res', name: 'ДТЕК ВДЕ', short: 'ВДЕ', kind: 'internal' },
  { id: 'co-holding', name: 'Корпоративний центр ДТЕК', short: 'КЦ', kind: 'internal' },
  { id: 'co-trading', name: 'Д.Трейдинг', short: 'Трейдинг', kind: 'internal' },
  { id: 'co-service', name: 'Д.Сервіс', short: 'Сервіс', kind: 'internal' },
  { id: 'co-modus', name: 'MODUS X', short: 'Модус X', kind: 'internal' },
  { id: 'co-academy', name: 'Академія ДТЕК', short: 'Академія', kind: 'academy' },
  { id: 'co-solutions', name: 'D.Solutions', short: 'Solutions', kind: 'internal' },
  { id: 'co-alfa', name: 'ТОВ «Альфа Консалт»', short: 'Альфа', kind: 'external', segment: 'key' },
  { id: 'co-club', name: 'ГО «Енергоклуб»', short: 'Енергоклуб', kind: 'external', segment: 'other' },
  { id: 'co-edu', name: 'ТОВ «Нова освіта»', short: 'Нова освіта', kind: 'external', segment: 'other' },
];

// Вигадані персони для входу без доступів і для демо-даних
export const PERSONAS: { id: string; name: string; email: string; roles: string[]; company: string | null; services?: string[]; position: string; phone: string }[] = [
  { id: 'u-admin', name: 'Ірина Коваль', email: 'iryna.koval@example.com', roles: ['admin'], company: 'co-academy', position: 'Адміністратор Академії', phone: '+380 50 000 01 01' },
  { id: 'u-deputy', name: 'Марія Петренко', email: 'mariia.petrenko@example.com', roles: ['admin_deputy', 'academy_staff'], company: 'co-academy', position: 'Заступник адміністратора', phone: '+380 50 000 01 02' },
  { id: 'u-staff-1', name: 'Оксана Бондар', email: 'oksana.bondar@example.com', roles: ['academy_staff'], company: 'co-academy', position: 'Менеджер програм', phone: '+380 50 000 02 01' },
  { id: 'u-staff-2', name: 'Ігор Сидоренко', email: 'ihor.sydorenko@example.com', roles: ['academy_staff'], company: 'co-academy', position: 'Тренер', phone: '+380 50 000 02 02' },
  { id: 'u-staff-3', name: 'Тетяна Лисенко', email: 'tetiana.lysenko@example.com', roles: ['academy_staff'], company: 'co-academy', position: 'Координатор навчання', phone: '+380 50 000 02 03' },
  { id: 'u-hr-energo', name: 'Наталія Кравець', email: 'nataliia.kravets@example.com', roles: ['customer'], company: 'co-energo', position: 'HR-бізнес-партнер', phone: '+380 50 000 03 01' },
  { id: 'u-hr-energo-2', name: 'Денис Олійник', email: 'denys.oliinyk@example.com', roles: ['customer'], company: 'co-energo', position: 'Організатор навчання', phone: '+380 50 000 03 02' },
  { id: 'u-hr-trading', name: 'Павло Руденко', email: 'pavlo.rudenko@example.com', roles: ['customer'], company: 'co-trading', position: 'HR-менеджер', phone: '+380 50 000 03 03' },
  { id: 'u-hr-service', name: 'Ганна Литвин', email: 'hanna.lytvyn@example.com', roles: ['customer'], company: 'co-service', position: 'HR-менеджер', phone: '+380 50 000 03 04' },
  { id: 'u-hr-grids', name: 'Сергій Ткаченко', email: 'serhii.tkachenko@example.com', roles: ['customer'], company: 'co-grids', position: 'Менеджер з навчання', phone: '+380 50 000 03 05' },
  { id: 'u-hr-res', name: 'Людмила Шевчук', email: 'liudmyla.shevchuk@example.com', roles: ['customer'], company: 'co-res', position: 'HR-бізнес-партнер', phone: '+380 50 000 03 06' },
  { id: 'u-hr-oilgas', name: 'Світлана Мороз', email: 'svitlana.moroz@example.com', roles: ['customer'], company: 'co-oilgas', position: 'HR-менеджер', phone: '+380 50 000 03 07' },
  { id: 'u-hr-holding', name: 'Роман Гончар', email: 'roman.honchar@example.com', roles: ['customer'], company: 'co-holding', position: 'Організатор подій', phone: '+380 50 000 03 08' },
  { id: 'u-hr-solutions', name: 'Катерина Поліщук', email: 'kateryna.polishchuk@example.com', roles: ['customer'], company: 'co-solutions', position: 'HR-менеджер', phone: '+380 50 000 03 09' },
  { id: 'u-hr-modus', name: 'Олександр Мельник', email: 'oleksandr.melnyk@example.com', roles: ['customer'], company: 'co-modus', position: 'HR-менеджер', phone: '+380 50 000 03 10' },
  { id: 'u-tech', name: 'Андрій Волков', email: 'andrii.volkov@example.com', roles: ['provider'], company: null, services: ['tech'], position: 'Технік', phone: '+380 50 000 04 01' },
  { id: 'u-furniture', name: 'Василь Кравчук', email: 'vasyl.kravchuk@example.com', roles: ['provider'], company: null, services: ['furniture'], position: 'Служба експлуатації', phone: '+380 50 000 04 02' },
  { id: 'u-catering', name: 'Галина Бойко', email: 'halyna.boiko@example.com', roles: ['provider'], company: null, services: ['catering'], position: 'Менеджер з кейтерингу', phone: '+380 50 000 04 03' },
  { id: 'u-stationery', name: 'Інна Ковальчук', email: 'inna.kovalchuk@example.com', roles: ['provider'], company: null, services: ['stationery'], position: 'Господарча служба', phone: '+380 50 000 04 04' },
  { id: 'u-cleaning', name: 'Ольга Савчук', email: 'olha.savchuk@example.com', roles: ['provider'], company: null, services: ['cleaning'], position: 'Служба прибирання', phone: '+380 50 000 04 05' },
  { id: 'u-security', name: 'Богдан Лук\'яненко', email: 'bohdan.lukianenko@example.com', roles: ['provider'], company: null, services: ['security', 'after_hours'], position: 'Охорона', phone: '+380 50 000 04 06' },
  { id: 'u-viewer', name: 'Володимир Гнатюк', email: 'volodymyr.hnatiuk@example.com', roles: ['viewer'], company: 'co-academy', position: 'Керівник Академії', phone: '+380 50 000 05 01' },
];

export const CANCEL_REASONS = [
  ['cr-moved', 'Перенесли захід'], ['cr-format', 'Змінився формат'], ['cr-group', 'Не набралась група'],
  ['cr-venue', 'Обрали інший майданчик'], ['cr-mistake', 'Помилка в заявці'], ['cr-other', 'Інше'],
] as const;

// кава-паузи й обіди: тип і скільки хвилин займають зону харчування
const MEALS: Record<string, { kind: 'coffee' | 'lunch'; min: number }> = {
  'si-coffee': { kind: 'coffee', min: 30 }, 'si-coffee-plus': { kind: 'coffee', min: 30 },
  'si-lunch': { kind: 'lunch', min: 60 }, 'si-buffet': { kind: 'lunch', min: 60 },
};
// упаковка й «пропонувати разом з обладнанням»
const PACKS: Record<string, { pack?: string; with?: string[] }> = {
  'si-flip-sheets': { pack: 'пачка 20 арк.', with: ['eq-flipchart'] },
  'si-flip-markers': { pack: 'набір 4 кольори', with: ['eq-flipchart'] },
  'si-a4': { pack: 'пачка 100 арк.' },
  'si-markers': { pack: 'набір 4 кольори' },
  'si-stickers': { pack: 'блок 100 шт.' },
};
// зони харчування [П-41]: малий кафетерій для груп до 20 осіб, Дзен-сад — для великих
export const CATERING_ZONES = [
  { id: 'zone-cafe', name: 'Кафетерій, 2 поверх', floor: 2, capacity: 20, room_id: null, note: 'Комфортно до 20 осіб' },
  { id: 'zone-zen', name: 'Дзен-сад', floor: 1, capacity: 80, room_id: 'room-zen', note: 'Для великих груп' },
];

/** Постачальники кейтерингу [П-44] — вигадані; справжній перелік веде адміністратор у налаштуваннях */
export const SUPPLIERS = [
  { id: 'sup-kava', name: 'Кава-брейк Сервіс', contact_name: 'Олена', email: 'orders@kava-break.example.com', phone: '+380 44 000 10 01', note: 'Кава-паузи до 150 осіб; замовлення за 2 робочі дні' },
  { id: 'sup-smak', name: 'Смак Кейтеринг', contact_name: 'Андрій', email: 'events@smak.example.com', phone: '+380 44 000 10 02', note: 'Обіди й фуршети, вегетаріанське меню; за 5 робочих днів' },
  { id: 'sup-bufet', name: 'Фуршет Плюс', contact_name: null, email: 'hello@furshet.example.com', phone: '+380 44 000 10 03', note: 'Вечірні фуршети в Дзен-саду' },
];

/** Записує всі довідники. Викликається на порожній базі. */
export function seedReference(db: Db) {
  const now = nowIso();
  for (const c of COMPANIES) db.insert('companies', { id: c.id, name: c.name, short_name: c.short, kind: c.kind, segment: (c as { segment?: string }).segment ?? null });

  for (const h of halls) {
    const r = ROOMS[h.name];
    if (!r) continue;
    db.insert('rooms', {
      id: r.id, code: r.code, name: r.name, floor: r.floor, area_m2: h.area_m2, capacity: h.capacity, kind: 'bookable',
      max_parallel: r.maxParallel ?? 1, buffer_before_min: r.buffer0 ? 0 : null, buffer_after_min: r.buffer0 ? 0 : null,
      description: h.description, photos_json: json(h.images), sort_order: r.order,
    });
    for (const [t, cap] of Object.entries(r.layouts)) db.insert('room_layouts', { room_id: r.id, layout_type: t, capacity: cap, is_default: t === r.def ? 1 : 0 });
  }
  // секції 218 [П-15]
  const bigIdeaPhotos = halls.find((h) => h.name === 'Big-idea')?.images ?? [];
  SECTION_IDS.forEach((id, i) => {
    db.insert('rooms', { id, code: `218.${i + 1}`, name: `218.${i + 1}`, floor: 2, area_m2: 90, capacity: 70, kind: 'bookable', description: `Секція ${i + 1} зали Big Idea. Зайнята секція блокує всю залу, вся зала — усі секції.`, photos_json: json(bigIdeaPhotos), sort_order: 11 + i }); // поки фото всієї Big Idea; власні фото секцій додамо пізніше
    db.insert('room_layouts', { room_id: id, layout_type: 'theater', capacity: 70, is_default: 1 });
    db.insert('room_layouts', { room_id: id, layout_type: 'classroom', capacity: 36, is_default: 0 });
    db.insert('room_relations', { id: `rel-218-${i + 1}`, room_id: id, related_room_id: 'room-218', kind: 'part_of', note: 'Секція Big Idea' });
  });
  // половини Unity [П-45]: зайнята половина блокує всю залу
  const unityPhotos = halls.find((h) => ROOMS[h.name]?.id === 'room-unity')?.images ?? [];
  UNITY_PARTS.forEach((id, i) => {
    db.insert('rooms', { id, code: `unity.${i + 1}`, name: `Unity ${i + 1}`, floor: 2, area_m2: 75, capacity: 55, kind: 'bookable', description: `Половина ${i + 1} зали Unity (розсувна перегородка). Зайнята половина блокує всю залу, вся зала — обидві половини.`, photos_json: json(unityPhotos), sort_order: 21 + i });
    db.insert('room_layouts', { room_id: id, layout_type: 'theater', capacity: 55, is_default: 0 });
    db.insert('room_layouts', { room_id: id, layout_type: 'classroom', capacity: 30, is_default: 0 });
    db.insert('room_layouts', { room_id: id, layout_type: 'islands', capacity: 36, is_default: 1 });
    db.insert('room_relations', { id: `rel-unity-${i + 1}`, room_id: id, related_room_id: 'room-unity', kind: 'part_of', note: 'Половина Unity' });
  });
  // робочі кабінети: у календарі не показуються
  db.insert('rooms', { id: 'room-office-105', code: '105', name: 'Кабінет 105', floor: 1, capacity: 6, kind: 'office', photos_json: '[]', sort_order: 200 });
  db.insert('rooms', { id: 'room-office-107', code: '107', name: 'Кабінет 107', floor: 1, capacity: 4, kind: 'office', photos_json: '[]', sort_order: 201 });
  db.insert('room_relations', { id: 'rel-terrace', room_id: 'room-terrace', related_room_id: 'room-zen', kind: 'requires', note: 'Тераса — лише разом з Дзен-садом' });
  db.insert('room_relations', { id: 'rel-near-1', room_id: 'room-excellence', related_room_id: 'room-openness', kind: 'near', note: 'Поруч' });
  db.insert('room_relations', { id: 'rel-near-2', room_id: 'room-unity', related_room_id: 'room-218', kind: 'near', note: 'Поруч' });

  SUPPLIERS.forEach((s, i) => db.insert('suppliers', { ...s, service_code: 'catering', is_active: 1, sort_order: i + 1 }));
  for (const t of EQUIPMENT_TYPES) db.insert('equipment_types', t);
  let n = 1;
  for (const [room, types] of Object.entries(ROOM_EQUIPMENT))
    for (const t of types) db.insert('equipment_items', { id: `eqi-${n}`, type_id: t, room_id: room, inventory_no: `INV-${String(n++).padStart(4, '0')}`, status: 'working' });
  for (const t of ['eq-mic', 'eq-mic', 'eq-mic', 'eq-laptop', 'eq-laptop', 'eq-clicker', 'eq-clicker'])
    db.insert('equipment_items', { id: `eqi-${n}`, type_id: t, room_id: null, inventory_no: `INV-${String(n++).padStart(4, '0')}`, status: 'working' });

  SERVICE_TYPES.forEach((s, i) => db.insert('service_types', { id: s.id, code: s.code, name: s.name, lead_working_days: s.lead, accept_sla_working_hours: s.sla, is_auto: s.auto, sort_order: i }));
  SERVICE_ITEMS.forEach(([id, type, name, unit, lead, change, free, rooms, visible], i) =>
    db.insert('service_items', {
      id, service_type_id: type, name, unit, default_quantity: unit === 'per_person' ? 'participants' : '1', min_lead_working_days: lead,
      change_until_working_days: change, free_cancel_until_working_days: free, room_codes_json: rooms ? json(rooms) : null, visible_to_customer: visible, sort_order: i,
      meal_kind: MEALS[id]?.kind ?? null, duration_min: MEALS[id]?.min ?? null, pack_label: PACKS[id]?.pack ?? null, suggest_with_json: PACKS[id]?.with ? json(PACKS[id].with) : null,
    }));
  CATERING_ZONES.forEach((z, i) => db.insert('catering_zones', { ...z, sort_order: i }));
  CANCEL_REASONS.forEach(([id, name], i) => db.insert('cancellation_reasons', { id, name, sort_order: i }));

  for (const p of PERSONAS) {
    db.insert('users', { id: p.id, full_name: p.name, email: p.email, phone: p.phone, position: p.position, company_id: p.company, service_type_codes_json: json(p.services ?? []), kind: 'persona', created_at: now });
    for (const r of p.roles) db.insert('user_roles', { user_id: p.id, role: r });
  }

  // правила «без погодження»
  const today = kyivDate(now);
  const year = today.slice(0, 4);
  const cal = new WorkCalendar(db);
  const endNextMonth = kyiv(now).plus({ months: 1 }).endOf('month').toISODate()!;
  db.insert('approval_rules', { id: 'rule-professionalism', room_id: 'room-professionalism', comment: 'Мала аудиторія', created_by: 'u-admin', created_at: now });
  db.insert('approval_rules', { id: 'rule-openness', room_id: 'room-openness', comment: 'Мала аудиторія', created_by: 'u-admin', created_at: now });
  db.insert('approval_rules', { id: 'rule-coworking-summer', room_id: 'room-coworking', valid_from: `${year}-06-01`, valid_to: `${year}-08-31`, comment: 'Літо: навантаження менше', created_by: 'u-admin', created_at: now });
  db.insert('approval_rules', { id: 'rule-person', user_id: 'u-hr-energo', valid_to: endNextMonth, comment: 'Серія тренінгів ДТЕК Енерго', created_by: 'u-admin', created_at: now });
  void cal;
}
