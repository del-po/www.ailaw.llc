// ==========================================================
// Small business declarations: the events its workflow steps wait for
// (orders/events.js). Each is a check on the month's record
// (Clients/{key}/Months/{yyyy-MM}), so it ticks however the change came in.
// The month is the step's own (an ongoing order runs one set of steps per
// month), or the reporting month for an order without months.
// A Firestore trigger on the Months records wakes the client's orders up
// (doors/index.js → declarationsMonthChanged).
// ==========================================================

import { registerEvents } from '../../orders/events.js';
import { findClient, monthRef, reportingMonth } from './data.js';

async function monthOf({ order, cycle }) {
  if (!order.clientId) return null;
  const client = await findClient({ clientId: order.clientId });
  if (!client) return null;
  return (await monthRef(client.id, cycle || reportingMonth()).get()).data() || null;
}

registerEvents({
  'declarations.income': {
    label: '1% · Income for the month is reported',
    service: 'small-business-declarations',
    check: async (ctx) => {
      const m = await monthOf(ctx);
      return !!m && m.income !== null && m.income !== undefined && !!m.reportedAt;
    },
  },
  'declarations.filed': {
    label: '1% · Tax amount entered (declaration filed)',
    service: 'small-business-declarations',
    check: async (ctx) => typeof (await monthOf(ctx))?.tax === 'number',
  },
  'declarations.delivered': {
    label: '1% · Declaration PDF sent to the client',
    service: 'small-business-declarations',
    check: async (ctx) => !!(await monthOf(ctx))?.deliveredAt,
  },
});
