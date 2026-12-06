// Made-up place names for a fictional state, so a card says where to go in words as well as numbers.
// The same centre number always gives the same name.
const DISTRICTS = [
  'Saptagiri', 'Nandipura', 'Kaveripet', 'Sundarnagar', 'Rampur Kalan', 'Devgarh', 'Harshanagar', 'Vijaypuram', 'Shantipur', 'Lakshmipet',
  'Madhavgiri', 'Ashokpur', 'Krishnavaram', 'Bhimanagar', 'Chandragiri', 'Indrapuram', 'Gokulpet', 'Narasapur', 'Parvatipuram', 'Ramgiri',
  'Siddhapur', 'Tirumala Palem', 'Udayagiri', 'Venkatapuram', 'Yadavpur', 'Anandpur', 'Balaramapuram', 'Chitrakoot Nagar', 'Dharmapuri Hills', 'Eshwarpur',
];
const VENUES = [
  'Government Junior College', 'Municipal High School', 'Model Public School', 'District Polytechnic',
  'Zilla Parishad School', "Women's College", 'Technical Institute', 'Central Public School',
];
const LOCALITIES = ['Station Road', 'Gandhi Nagar', 'Market Road', 'Nehru Colony', 'Civil Lines', 'Temple Street', 'Park Road', 'Ring Road'];

export const districtName = (district: number) => DISTRICTS[(district - 1) % DISTRICTS.length]!;

/** Centres 1 to 450 are spread over 30 districts, so a district's centres are 30 apart. */
export function centreName(centreId: number, district: number) {
  const k = Math.floor((centreId - 1) / 30);
  return `${VENUES[k % VENUES.length]}, ${LOCALITIES[(k + district) % LOCALITIES.length]}, ${districtName(district)}`;
}
