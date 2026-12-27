/** Tells the name of a company from that of a role by the words in it. */

const words = (text: string) => text.trim().split(/\s+/);

/** What people are called at work. The word counts wherever it stands: "Lead Nurse, Night Shift". */
const ROLE_WORDS = words(`
  accountant actor administrator adviser advisor agent ambassador analyst apprentice architect
  artist assistant associate attorney auditor baker barista bartender bookkeeper buyer captain
  caregiver carer carpenter cashier ceo cfo chair chairman chairperson chairwoman chef chief
  cleaner clerk co-founder coach consultant controller cook coo coordinator copywriter counsel
  counsellor counselor cto dean dentist deputy designer developer dietitian director dispatcher
  doctor driver economist editor educator electrician engineer estimator examiner executive
  facilitator fellow firefighter foreman founder freelancer generalist geologist guard handler
  head hygienist illustrator inspector installer instructor intern interpreter investigator
  journalist judge labourer laborer lawyer lead leader lecturer librarian machinist manager
  mechanic member mentor merchandiser midwife nanny nurse officer operator optician organiser
  organizer owner paralegal paramedic partner pharmacist photographer physician physicist pilot
  planner plumber porter practitioner president principal producer professor programmer
  promoter psychologist receptionist recruiter registrar reporter representative researcher
  resident scholar scientist secretary server solicitor specialist statistician steward
  strategist superintendent supervisor surgeon surveyor svp tailor teacher technician
  technologist teller tester therapist trainee trainer translator treasurer trustee tutor
  underwriter vet volunteer vp waiter waitress warden welder worker writer
`);

/** What companies are called. "Library Assistant" is a role, so a role's word goes first. */
const COMPANY_WORDS = words(`
  academy ag agency airlines airport associates association bakery bank bros brothers cafe center
  centre charity church city clinic club co college company cooperative corp corporation council
  county department dept faculty federation foods foundation gmbh group gym holdings hospital hotel
  inc industries institute insurance kg kitchen lab laboratories laboratory labs library limited
  llc llp logistics ltd mutual ministry motors museum nhs office partners partnership pharmacy
  plc press pvt restaurant school schools se society solutions spa store stores studio studios
  supermarket systems technologies theater theatre trust union university ventures warehouse
`);

/** "Welder", "Illustrator": trades there is no end of. A company may end the same way. */
const TRADE_RE = /(?:ologist|ician|ographer|therapist)$/;

const HEAD_END_RE = /[,(|]|\s(?:of|for|in|to|at|and)\s|\s[&–—-]\s/;
/** "Engineer II", "Analyst 3" */
const LEVEL_RE = /\s+(?:[IVX]+|\d+|jr\.?|sr\.?)$/i;

const ROLE_LABEL =
  "role|(?:job )?title|designation|occupation|(?:occupation or )?position(?: held)?|degree|qualification|title of qualification(?: awarded)?";
const COMPANY_LABEL =
  "client|company|employer|name (?:and address )?of (?:the )?employer|school|institution|name and type of organi[sz]ation(?: providing education and training)?";
/** "Role: Analyst" and "Client: Northwind" say it themselves. A form may set the label apart. */
const LABEL_RE = new RegExp(`^(?:(${ROLE_LABEL})|${COMPANY_LABEL})\\s*[:|]\\s*`, "i");

export const isNameLabel = (line: string) => LABEL_RE.test(line);
export const stripNameLabel = (line: string) => line.replace(LABEL_RE, "");

const isRole = (word: string) => ROLE_WORDS.includes(word) || TRADE_RE.test(word);
const isCompany = (word: string) => COMPANY_WORDS.includes(word);
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\d-]+/gu) ?? [];
const frontOf = (name: string) => name.split(HEAD_END_RE)[0] ?? "";
/** The last word before "of" or a comma says what it is: "Bank Teller", "Bank of Leeds". */
const headOf = (name: string) => wordsIn(frontOf(name).replace(LEVEL_RE, "")).at(-1) ?? "";

/** Whether text names a person's role or a company, whatever stands in front of that. */
export const endsAsName = (text: string) => isRole(headOf(text)) || isCompany(headOf(text));

/** 1 for the name of a role, -1 for that of a company, and 0 when no word in it says. */
export function kindOf(name: string): number {
  const label = LABEL_RE.exec(name);
  if (label) return label[1] ? 1 : -1;
  const last = headOf(name);
  if (isRole(last)) return 1;
  if (isCompany(last) || /^the\s/i.test(name)) return -1;
  if (wordsIn(frontOf(name)).some(isRole)) return 1;
  return wordsIn(name).some(isCompany) ? -1 : 0;
}
