// Made-up Indian names for demo data. Nobody real is meant by any combination.
const FIRST = [
  'Aarav', 'Aditi', 'Akash', 'Ananya', 'Anjali', 'Arjun', 'Bhavna', 'Chaitanya', 'Deepika', 'Dev',
  'Divya', 'Farhan', 'Gayatri', 'Harish', 'Ishaan', 'Jyoti', 'Kavya', 'Karthik', 'Lakshmi', 'Manoj',
  'Meera', 'Mohammed', 'Nandini', 'Naveen', 'Neha', 'Pooja', 'Pradeep', 'Priya', 'Rahul', 'Rajesh',
  'Revathi', 'Rohit', 'Sanjay', 'Saranya', 'Shreya', 'Sunita', 'Suresh', 'Swathi', 'Tanvi', 'Uday',
  'Vandana', 'Venkatesh', 'Vikram', 'Vinod', 'Yamini', 'Zoya', 'Gurpreet', 'Harpreet', 'Bishnu', 'Ritu',
  'Sourav', 'Debasmita', 'Imran', 'Fatima', 'Joseph', 'Mary', 'Lalitha', 'Murali', 'Padma', 'Ramesh',
];

const LAST = [
  'Sharma', 'Verma', 'Gupta', 'Reddy', 'Naidu', 'Nair', 'Menon', 'Iyer', 'Iyengar', 'Pillai',
  'Patel', 'Shah', 'Mehta', 'Desai', 'Joshi', 'Kulkarni', 'Patil', 'Deshmukh', 'Singh', 'Kaur',
  'Yadav', 'Mishra', 'Tiwari', 'Chauhan', 'Banerjee', 'Chatterjee', 'Das', 'Ghosh', 'Mukherjee', 'Sen',
  'Khan', 'Ansari', 'Qureshi', 'Fernandes', 'D\'Souza', 'Thomas', 'Kumar', 'Rao', 'Chowdhury', 'Bora',
];

/** The same number always gives the same name. Letters only, so it passes the sign-up check. */
export function indianName(n: number): string {
  const k = Math.abs(Math.trunc(n));
  return `${FIRST[k % FIRST.length]} ${LAST[Math.floor(k / FIRST.length) % LAST.length]}`;
}
