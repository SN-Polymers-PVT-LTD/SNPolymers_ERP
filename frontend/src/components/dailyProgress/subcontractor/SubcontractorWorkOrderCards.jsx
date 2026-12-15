import React, { useMemo, useState } from 'react';
import { Badge, Button, Input, SkeletonCard } from '../../ui';

const SubcontractorWorkOrderCards = ({
  projects = [],
  workDate,
  isLoading = false,
  onSelectWO
}) => {
  const [statusFilter, setStatusFilter] = useState('Running');
  const [searchQuery, setSearchQuery] = useState('');

  const runningCount = useMemo(
    () => projects.filter((p) => p.status === 'Running').length,
    [projects]
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((project) => {
      if (statusFilter === 'Running' && project.status !== 'Running') {
        return false;
      }
      if (!q) return true;
      const haystack = [
        project.work_order_no,
        project.estimate_no,
        project.zone,
        project.department,
        project.site_details,
        project.district,
        project.state
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [projects, statusFilter, searchQuery]);

  return (
    <div className="glass-panel rounded-3xl border border-white/5 p-6 relative overflow-hidden space-y-5">
      {/* Subtle Background Watermark Icon (Cost Estimate pattern) */}
      <div className="absolute top-0 right-0 p-6 opacity-[0.03] pointer-events-none" aria-hidden="true">
        <svg className="w-32 h-32 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1}
            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
          />
        </svg>
      </div>

      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 relative z-10">
        <div>
          <h3 className="text-xs uppercase font-extrabold tracking-widest text-slate-400">
            {statusFilter === 'Running' ? 'Active Work Orders' : 'All Assigned Work Orders'}
          </h3>
          <p className="text-[11px] font-bold text-slate-400 font-mono mt-1">
            Found {filteredProjects.length} work order{filteredProjects.length === 1 ? '' : 's'} · Select a card to log or inspect progress
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant={statusFilter === 'Running' ? 'secondary' : 'ghost'}
              onClick={() => setStatusFilter('Running')}
            >
              Active ({runningCount})
            </Button>
            <Button
              size="xs"
              variant={statusFilter === 'All' ? 'secondary' : 'ghost'}
              onClick={() => setStatusFilter('All')}
            >
              All ({projects.length})
            </Button>
          </div>

          <div className="w-full sm:w-64">
            <Input
              type="text"
              size="sm"
              aria-label="Filter work orders"
              placeholder="Search WO, zone, site..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Cards Grid */}
      <div className="relative z-10">
        {isLoading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="text-center py-14 px-4 border border-dashed border-white/10 rounded-2xl space-y-3">
            <p className="text-xs uppercase font-extrabold tracking-widest text-slate-400">
              {searchQuery.trim()
                ? 'No work orders match your search.'
                : statusFilter === 'Running' && projects.length > 0
                  ? 'No active (Running) work orders available.'
                  : 'No work orders available for your account.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {searchQuery.trim() && (
                <Button variant="ghost" size="xs" onClick={() => setSearchQuery('')}>
                  Clear Search
                </Button>
              )}
              {statusFilter === 'Running' && projects.length > 0 && (
                <Button variant="secondary" size="xs" onClick={() => setStatusFilter('All')}>
                  Show All Work Orders ({projects.length})
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredProjects.map((project) => {
              const isRunning = project.status === 'Running';
              const locationLine =
                project.site_details ||
                [project.district, project.state].filter(Boolean).join(', ');

              return (
                <button
                  key={project.work_order_no}
                  type="button"
                  onClick={() => onSelectWO(project.work_order_no)}
                  className="text-left w-full glass-panel glass-card-hover p-5 rounded-2xl border border-white/5 hover:border-amber-500/30 cursor-pointer transition duration-300 flex flex-col justify-between gap-4 group relative"
                >
                  <div className="flex justify-between items-start gap-4 w-full">
                    <div className="min-w-0">
                      <span className="text-xl font-black text-amber-500 font-mono tracking-wide block mb-1.5">
                        WO: {project.work_order_no}
                      </span>
                      <span className="text-xs text-slate-400 font-medium block">
                        Area Code:{' '}
                        <span className="font-mono font-bold text-slate-200">
                          {project.zone || 'N/A'}
                        </span>
                        {project.department ? ` · ${project.department}` : ''}
                      </span>
                      {locationLine && (
                        <span
                          className="text-[11px] text-slate-400 block truncate mt-1"
                          title={locationLine}
                        >
                          {locationLine}
                        </span>
                      )}
                    </div>

                    <div className="flex items-start gap-2.5 shrink-0">
                      {project.estimate_no && (
                        <span className="text-sm font-black text-slate-100 font-mono text-right pt-1">
                          {project.estimate_no}
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        className="h-8 w-8 rounded-xl bg-white/5 group-hover:bg-amber-500/15 border border-white/10 flex items-center justify-center text-slate-400 group-hover:text-amber-500 transition-all duration-300 shrink-0"
                      >
                        <svg className="w-4 h-4 stroke-[2.5]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                        </svg>
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center border-t border-white/5 pt-3.5 mt-1 w-full">
                    <Badge variant={isRunning ? 'emerald' : 'red'} showDot>
                      {isRunning ? 'Active' : (project.status || 'Unknown')}
                    </Badge>

                    <div className="text-right">
                      <span className="text-[9px] text-slate-400 uppercase font-bold block">
                        Selected Date
                      </span>
                      <span className="text-xs font-extrabold text-slate-200 font-mono">
                        {workDate}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default SubcontractorWorkOrderCards;
