import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  getTodayIstDateString,
  isValidCalendarDate,
  isFutureIstDate
} from '../components/dailyProgress/subcontractor/subcontractQtyMath';

/**
 * useDailyProgressUrlState
 *
 * Bi-directionally synchronizes Daily Work Progress dashboard, directory,
 * subcontractor daily entry/history, and sheet states with URL search parameters:
 * - tab: 'dashboard' (default) | 'directory' | 'subcontractor'
 * - wo: active work order number (drill-down into sheet or subcontractor tab)
 * - work_date: YYYY-MM-DD (subcontractor daily entry date, <= today IST)
 * - sub_tab: 'entry' (default) | 'history'
 * - sub_page: subcontractor history pagination page
 * - search_wo: directory filter by work order
 * - dept: directory filter by department
 * - zone: directory filter by zone
 * - page: directory pagination page
 * - feed_page: dashboard activity feed page
 * - modal: 'create' | 'break_request'
 */
export function useDailyProgressUrlState() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  // 1. Tab control ('dashboard' | 'directory' | 'subcontractor')
  const urlTab = searchParams.get('tab');
  const currentTab =
    urlTab === 'directory'
      ? 'directory'
      : urlTab === 'subcontractor'
        ? 'subcontractor'
        : 'dashboard';

  const setCurrentTab = useCallback((newTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (newTab === 'directory') {
        next.set('tab', 'directory');
      } else if (newTab === 'subcontractor') {
        next.set('tab', 'subcontractor');
      } else {
        next.delete('tab');
      }

      if (newTab !== 'subcontractor') {
        if (prev.get('tab') === 'subcontractor') next.delete('wo');
        next.delete('work_date');
        next.delete('sub_tab');
        next.delete('sub_page');
      }
      return next;
    });
  }, [setSearchParams]);

  // 2. Active Work Order (drill-down & subcontractor context)
  const activeWONo = searchParams.get('wo') || '';

  const selectWO = useCallback((woNo) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (woNo) {
        next.set('wo', woNo);
      } else {
        next.delete('wo');
      }
      next.delete('modal');
      next.delete('report_id');
      next.delete('feed_page');
      next.delete('sub_page');
      return next;
    });
  }, [setSearchParams]);

  const jumpToSubcontractorTab = useCallback((woNo) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'subcontractor');
      if (woNo) {
        next.set('wo', woNo);
      }
      next.set('sub_tab', 'entry');
      next.delete('sub_page');
      next.delete('feed_page');
      next.delete('modal');
      next.delete('report_id');
      return next;
    });
  }, [setSearchParams]);

  const clearWO = useCallback(() => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1);
    } else {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('wo');
        next.delete('modal');
        next.delete('report_id');
        next.delete('sub_page');
        return next;
      }, { replace: true });
    }
  }, [navigate, setSearchParams]);

  // 2b. Subcontractor Daily Entry Date, Sub-tab & History Pagination
  const rawWorkDate = searchParams.get('work_date') || '';
  const todayIst = getTodayIstDateString();
  const workDate =
    isValidCalendarDate(rawWorkDate) && !isFutureIstDate(rawWorkDate)
      ? rawWorkDate
      : todayIst;

  const setWorkDate = useCallback((nextDate) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      const safeDate =
        isValidCalendarDate(nextDate) && !isFutureIstDate(nextDate)
          ? nextDate
          : getTodayIstDateString();
      next.set('work_date', safeDate);
      return next;
    });
  }, [setSearchParams]);

  const rawSubTab = searchParams.get('sub_tab');
  const subTab = rawSubTab === 'history' ? 'history' : 'entry';

  const setSubTab = useCallback((nextSubTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextSubTab === 'history') {
        next.set('sub_tab', 'history');
      } else {
        next.delete('sub_tab');
      }
      return next;
    });
  }, [setSearchParams]);

  const openSubcontractorEntryForDate = useCallback((date) => {
    if (!isValidCalendarDate(date) || isFutureIstDate(date)) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('work_date', date);
      next.delete('sub_tab');
      return next;
    });
  }, [setSearchParams]);

  const subPageParam = parseInt(searchParams.get('sub_page'), 10);
  const subPage = !isNaN(subPageParam) && subPageParam > 0 ? subPageParam : 1;

  const setSubPage = useCallback((newPage) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      const val = typeof newPage === 'function' ? newPage(subPage) : newPage;
      if (val > 1) {
        next.set('sub_page', String(val));
      } else {
        next.delete('sub_page');
      }
      return next;
    }, { replace: true });
  }, [subPage, setSearchParams]);

  // 3. Directory Search Filters (debounced)
  const urlSearchWO = searchParams.get('search_wo') || searchParams.get('q') || '';
  const [searchWO, setSearchWO] = useState(urlSearchWO);

  const urlSearchDept = searchParams.get('dept') || '';
  const [searchDept, setSearchDept] = useState(urlSearchDept);

  const urlSearchZone = searchParams.get('zone') || '';
  const [searchZone, setSearchZone] = useState(urlSearchZone);

  useEffect(() => { setSearchWO(urlSearchWO); }, [urlSearchWO]);
  useEffect(() => { setSearchDept(urlSearchDept); }, [urlSearchDept]);
  useEffect(() => { setSearchZone(urlSearchZone); }, [urlSearchZone]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        let changed = false;

        const trimmedWO = searchWO.trim();
        const currentWO = next.get('search_wo') || next.get('q') || '';
        if (trimmedWO !== currentWO) {
          if (trimmedWO) next.set('search_wo', trimmedWO);
          else next.delete('search_wo');
          next.delete('q');
          changed = true;
        }

        const trimmedDept = searchDept.trim();
        const currentDept = next.get('dept') || '';
        if (trimmedDept !== currentDept) {
          if (trimmedDept) next.set('dept', trimmedDept);
          else next.delete('dept');
          changed = true;
        }

        const trimmedZone = searchZone.trim();
        const currentZone = next.get('zone') || '';
        if (trimmedZone !== currentZone) {
          if (trimmedZone) next.set('zone', trimmedZone);
          else next.delete('zone');
          changed = true;
        }

        if (changed) {
          next.delete('page');
        }

        return changed ? next : prev;
      }, { replace: true });
    }, 300);

    return () => clearTimeout(timer);
  }, [searchWO, searchDept, searchZone, setSearchParams]);

  // 4. Directory Pagination (page)
  const pageParam = parseInt(searchParams.get('page'), 10);
  const dirPage = !isNaN(pageParam) && pageParam > 0 ? pageParam : 1;

  const setDirPage = useCallback((newPage) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      const val = typeof newPage === 'function' ? newPage(dirPage) : newPage;
      if (val > 1) {
        next.set('page', String(val));
      } else {
        next.delete('page');
      }
      return next;
    }, { replace: true });
  }, [dirPage, setSearchParams]);

  // 5. Dashboard Feed Pagination (feed_page)
  const feedPageParam = parseInt(searchParams.get('feed_page'), 10);
  const pageFeed = !isNaN(feedPageParam) && feedPageParam > 0 ? feedPageParam : 1;

  const setPageFeed = useCallback((newPage) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      const val = typeof newPage === 'function' ? newPage(pageFeed) : newPage;
      if (val > 1) {
        next.set('feed_page', String(val));
      } else {
        next.delete('feed_page');
      }
      return next;
    }, { replace: true });
  }, [pageFeed, setSearchParams]);

  // 6. Modal States
  const modalParam = searchParams.get('modal');
  const showCreateFlow = modalParam === 'create';
  const showBreakRequestFlow = modalParam === 'break_request';

  const openCreateFlow = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('modal', 'create');
      return next;
    });
  }, [setSearchParams]);

  const closeCreateFlow = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (next.get('modal') === 'create') {
        next.delete('modal');
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const openBreakRequestFlow = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('modal', 'break_request');
      return next;
    });
  }, [setSearchParams]);

  const closeBreakRequestFlow = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (next.get('modal') === 'break_request') {
        next.delete('modal');
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  return {
    currentTab,
    setCurrentTab,
    activeWONo,
    selectWO,
    jumpToSubcontractorTab,
    clearWO,
    workDate,
    setWorkDate,
    openSubcontractorEntryForDate,
    subTab,
    setSubTab,
    subPage,
    setSubPage,
    searchWO,
    setSearchWO,
    searchDept,
    setSearchDept,
    searchZone,
    setSearchZone,
    dirPage,
    setDirPage,
    pageFeed,
    setPageFeed,
    showCreateFlow,
    openCreateFlow,
    closeCreateFlow,
    showBreakRequestFlow,
    openBreakRequestFlow,
    closeBreakRequestFlow
  };
}
