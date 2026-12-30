// Tabs of the mobile search sheet. Buy + Plots and Rent + PG are one tab each;
// the backend understands both the combined keys and the single ones, which the
// desktop bar and older links still use.
export const SEARCH_TAB_LABEL = {
  'buy-plots': 'Buy/Plots',
  'rent-pg': 'Rent/PG',
  commercial: 'Commercial',
  buy: 'Buy',
  plots: 'Plots/Land',
  rent: 'Rent',
  pg: 'PG'
};

const COMBINED = { buy: 'buy-plots', plots: 'buy-plots', rent: 'rent-pg', pg: 'rent-pg' };

/** Any tab key → the sheet tab that shows it ("pg" → "rent-pg"). */
export const toSheetTab = (key) => COMBINED[key] || key;

export const isCombinedTab = (key) => key === 'buy-plots' || key === 'rent-pg';
