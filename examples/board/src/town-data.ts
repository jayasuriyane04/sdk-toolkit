/** Sample municipal account. Nothing here is a real assessment, and no money moves. */
export const townName = 'White Town Civic Desk';

export const resident = {
  name: 'R. Kavitha',
  assessment: 'PT-1184',
  address: '18, Rue Suffren, White Town, Puducherry 605001',
  ward: 'Ward 12, White Town',
};

export const dues = {
  property: { period: '2026–27', amount: 3240, due: '31 Jan 2027', status: 'due' as const },
  water: { period: 'Dec 2026', amount: 480, due: '15 Jan 2027', status: 'due' as const },
};

export const office = {
  name: 'White Town Civic Desk',
  address: 'Gingee Salai, Puducherry 605001',
  hours: 'Monday to Friday, 10:00 to 17:00',
  phone: '0413 233 4455',
};

export function townView() {
  return { department: townName, resident, dues, office };
}
