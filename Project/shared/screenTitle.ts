import { labels } from './labels.js';

// Titles mirror existing nav labels and page headings. The dashboard heading is the
// advisor's name, so the note stores the nav label instead of that name.
const TITLES: Record<string, string> = {
  '/': labels.nav.dashboard,
  '/dashboard': labels.nav.dashboard,
  '/today': labels.tasks.today,
  '/deals': 'עסקאות והלימה',
  '/clients': labels.clientsPage.title,
  '/forecast': labels.forecast.title,
  '/expected': labels.expectedDeals.title,
  '/targets': labels.monthlyTargets.title,
  '/agreement': 'גרסת הסכם',
  '/settings': labels.settingsTitle,
};

export function screenTitleForPath(pathWithQuery: string): string {
  const hashless = pathWithQuery.split('#')[0] ?? pathWithQuery;
  const [pathname = '/', query = ''] = hashless.split('?');
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (path === '/tasks') {
    const due = new URLSearchParams(query).get('due');
    if (due === 'overdue') return 'משימות באיחור';
    if (due === 'upcoming') return 'משימות בהמשך';
    return 'משימות להיום';
  }
  return TITLES[path] ?? 'מסך';
}
