import type { BookLanguage } from '@/domain/models';

export type HistoryEntryType = 'event' | 'person' | 'place';

export type HistoryPeriodKey =
  | 'pre_prophethood'
  | 'makkan'
  | 'madinan'
  | 'later_history';

export type HistoryConfidence =
  | 'established_event'
  | 'approximate_date'
  | 'disputed_details'
  | 'user_notes';

export interface HistorySourceAttribution {
  label: string;
  verification: 'consensus_outline' | 'user_approved' | 'unverified';
}

export interface HistoryConflictingReport {
  report: string;
  source: string;
}

export interface HistoryEntryRecord {
  id: string;
  ownerId: string;
  entryType: HistoryEntryType;
  periodKey: HistoryPeriodKey;
  sortOrder: number;
  title: string;
  titleUr: string | null;
  dateLabel: string;
  summary: string;
  summaryUr: string | null;
  confidence: HistoryConfidence;
  sources: HistorySourceAttribution[];
  conflictingReports: HistoryConflictingReport[];
  relatedPeople: string[];
  relatedPlaces: string[];
  linkedBookId: string | null;
  linkedVaultItemId: string | null;
  language: BookLanguage;
  isCurated: boolean;
  visibility: 'private';
  createdAt: string;
  updatedAt: string;
}

export const HISTORY_PERIODS: readonly { key: HistoryPeriodKey | 'all'; label: string; labelUr: string }[] = [
  { key: 'all', label: 'All Periods', labelUr: 'تمام ادوار' },
  { key: 'pre_prophethood', label: 'Pre-Prophethood', labelUr: 'قبلِ بعثت' },
  { key: 'makkan', label: 'Makkan', labelUr: 'مکی دور' },
  { key: 'madinan', label: 'Madinan', labelUr: 'مدنی دور' },
  { key: 'later_history', label: 'Later History', labelUr: 'بعد کی تاریخ' },
];

export const HISTORY_CONFIDENCE_META: Record<
  HistoryConfidence,
  { label: string; tone: 'accent' | 'highlight' | 'warning' | 'secondary' }
> = {
  established_event: { label: 'ESTABLISHED EVENT', tone: 'accent' },
  approximate_date: { label: 'APPROXIMATE DATE', tone: 'highlight' },
  disputed_details: { label: 'DISPUTED DETAILS', tone: 'warning' },
  user_notes: { label: 'PERSONAL SOURCE NOTE', tone: 'secondary' },
};

/**
 * Intentionally minimal, high-level chronological anchors ONLY.
 * Zero invented hadith numbers, page citations, or AI-generated genealogies.
 * Users verify exact wording/dates against their own primary Seerah books and
 * add their own source-attributed entries.
 */
export const CURATED_SEERAH_ANCHORS: readonly HistoryEntryRecord[] = [
  {
    id: 'curated-elephant-year',
    ownerId: 'curated',
    entryType: 'event',
    periodKey: 'pre_prophethood',
    sortOrder: 10,
    title: 'Birth in the Year of the Elephant',
    titleUr: 'عام الفیل میں ولادت',
    dateLabel: '~570 CE (approximate)',
    summary:
      'Birth of Prophet Muhammad (peace be upon him) in Makkah, traditionally associated with the Year of the Elephant.',
    summaryUr:
      'نبی کریم ﷺ کی مکہ مکرمہ میں ولادت، جسے روایتی طور پر عام الفیل سے منسوب کیا جاتا ہے۔',
    confidence: 'approximate_date',
    sources: [
      {
        label: 'High-level Seerah outline — verify exact date/report in your primary Seerah book',
        verification: 'consensus_outline',
      },
    ],
    conflictingReports: [
      {
        report:
          'Historical sources discuss slightly different estimates for the exact month, day, and CE year corresponding to the Year of the Elephant.',
        source: 'General classical Seerah historiography (verify specific opinions in your book)',
      },
    ],
    relatedPeople: ['Prophet Muhammad (pbuh)', 'Aminah bint Wahb', 'Abdul-Muttalib'],
    relatedPlaces: ['Makkah'],
    linkedBookId: null,
    linkedVaultItemId: null,
    language: 'mixed',
    isCurated: true,
    visibility: 'private',
    createdAt: '2026-12-30T00:00:00Z',
    updatedAt: '2026-12-30T00:00:00Z',
  },
  {
    id: 'curated-first-revelation',
    ownerId: 'curated',
    entryType: 'event',
    periodKey: 'makkan',
    sortOrder: 20,
    title: 'First Revelation at Cave Hira',
    titleUr: 'غارِ حرا میں پہلی وحی',
    dateLabel: '~610 CE (approximate)',
    summary:
      'Beginning of revelation in Cave Hira on Jabal al-Noor near Makkah, marking the start of the Makkan period.',
    summaryUr:
      'مکہ کے قریب جبلِ نور پر واقع غارِ حرا میں وحی کا آغاز، جہاں سے مکی دور شروع ہوتا ہے۔',
    confidence: 'disputed_details',
    sources: [
      {
        label: 'High-level Seerah outline — verify exact narration in your primary Seerah/Hadith book',
        verification: 'consensus_outline',
      },
    ],
    conflictingReports: [
      {
        report:
          'Reports place the event in Ramadan; scholars note differing reports regarding the exact night and chronological ordering of early surahs.',
        source: 'Verify exact opinions with your study text or qualified teacher',
      },
    ],
    relatedPeople: ['Prophet Muhammad (pbuh)', 'Khadijah bint Khuwaylid (ra)', 'Waraqah ibn Nawfal'],
    relatedPlaces: ['Cave Hira', 'Makkah'],
    linkedBookId: null,
    linkedVaultItemId: null,
    language: 'mixed',
    isCurated: true,
    visibility: 'private',
    createdAt: '2026-12-30T00:00:00Z',
    updatedAt: '2026-12-30T00:00:00Z',
  },
  {
    id: 'curated-hijrah-madinah',
    ownerId: 'curated',
    entryType: 'event',
    periodKey: 'madinan',
    sortOrder: 30,
    title: 'Migration (Hijrah) to Madinah',
    titleUr: 'مدینہ منورہ کی طرف ہجرت',
    dateLabel: '622 CE / 1 AH',
    summary:
      'Migration from Makkah to Yathrib (Madinah), establishing the Muslim community and marking the start of the Hijri calendar.',
    summaryUr:
      'مکہ سے مدینہ کی طرف ہجرت، جس سے اسلامی معاشرے کا قیام اور ہجری تقویم کا آغاز ہوا۔',
    confidence: 'established_event',
    sources: [
      {
        label: 'High-level Seerah consensus — verify timeline details in your primary book',
        verification: 'consensus_outline',
      },
    ],
    conflictingReports: [],
    relatedPeople: ['Prophet Muhammad (pbuh)', 'Abu Bakr al-Siddiq (ra)'],
    relatedPlaces: ['Makkah', 'Madinah', 'Quba'],
    linkedBookId: null,
    linkedVaultItemId: null,
    language: 'mixed',
    isCurated: true,
    visibility: 'private',
    createdAt: '2026-12-30T00:00:00Z',
    updatedAt: '2026-12-30T00:00:00Z',
  },
  {
    id: 'curated-hudaybiyyah',
    ownerId: 'curated',
    entryType: 'event',
    periodKey: 'madinan',
    sortOrder: 40,
    title: 'Treaty of Hudaybiyyah',
    titleUr: 'صلحِ حدیبیہ',
    dateLabel: '6 AH / ~628 CE',
    summary:
      'Peace treaty concluded at al-Hudaybiyyah between the Muslim community in Madinah and the Quraysh of Makkah.',
    summaryUr:
      'مدینہ کے مسلمانوں اور قریشِ مکہ کے درمیان حدیبیہ کے مقام پر طے پانے والا معاہدہ۔',
    confidence: 'established_event',
    sources: [
      {
        label: 'High-level Seerah consensus — verify treaty terms in your primary book',
        verification: 'consensus_outline',
      },
    ],
    conflictingReports: [],
    relatedPeople: ['Prophet Muhammad (pbuh)'],
    relatedPlaces: ['Al-Hudaybiyyah', 'Makkah', 'Madinah'],
    linkedBookId: null,
    linkedVaultItemId: null,
    language: 'mixed',
    isCurated: true,
    visibility: 'private',
    createdAt: '2026-12-30T00:00:00Z',
    updatedAt: '2026-12-30T00:00:00Z',
  },
  {
    id: 'curated-farewell-pilgrimage',
    ownerId: 'curated',
    entryType: 'event',
    periodKey: 'madinan',
    sortOrder: 50,
    title: 'Farewell Pilgrimage (Hajjat al-Wada)',
    titleUr: 'حجۃ الوداع',
    dateLabel: '10 AH / 632 CE',
    summary:
      'Final pilgrimage led by the Prophet (peace be upon him) to Makkah, including the sermon delivered at Arafah.',
    summaryUr:
      'نبی کریم ﷺ کا آخری حج اور میدانِ عرفات میں دیا گیا تاریخی خطبہ۔',
    confidence: 'established_event',
    sources: [
      {
        label: 'High-level Seerah consensus — verify exact sermon wording across authenticated collections',
        verification: 'consensus_outline',
      },
    ],
    conflictingReports: [
      {
        report:
          'Individual wording differences exist across classical narrations summarizing the sermon; compare authenticated chains rather than merging variants silently.',
        source: 'Verify against authenticated Hadith/Seerah references',
      },
    ],
    relatedPeople: ['Prophet Muhammad (pbuh)'],
    relatedPlaces: ['Makkah', 'Arafah'],
    linkedBookId: null,
    linkedVaultItemId: null,
    language: 'mixed',
    isCurated: true,
    visibility: 'private',
    createdAt: '2026-12-30T00:00:00Z',
    updatedAt: '2026-12-30T00:00:00Z',
  },
];

export function filterHistoryEntries(
  entries: readonly HistoryEntryRecord[],
  criteria: {
    period?: HistoryPeriodKey | 'all';
    entryType?: HistoryEntryType | 'all';
    query?: string;
    personFilter?: string | 'all';
  }
): HistoryEntryRecord[] {
  const q = (criteria.query ?? '').trim().toLowerCase();
  const person = (criteria.personFilter ?? 'all').trim().toLowerCase();

  return [...entries]
    .filter((entry) => {
      if (criteria.period && criteria.period !== 'all' && entry.periodKey !== criteria.period) {
        return false;
      }
      if (
        criteria.entryType &&
        criteria.entryType !== 'all' &&
        entry.entryType !== criteria.entryType
      ) {
        return false;
      }
      if (person !== 'all') {
        const hasPerson = entry.relatedPeople.some((p) => p.toLowerCase().includes(person));
        if (!hasPerson && !entry.title.toLowerCase().includes(person)) {
          return false;
        }
      }
      if (q) {
        const hay = [
          entry.title,
          entry.titleUr ?? '',
          entry.dateLabel,
          entry.summary,
          entry.summaryUr ?? '',
          entry.relatedPeople.join(' '),
          entry.relatedPlaces.join(' '),
          entry.sources.map((s) => s.label).join(' '),
          entry.conflictingReports.map((c) => `${c.report} ${c.source}`).join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
}
