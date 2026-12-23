export type SkeletonVariant =
  | "workspace"
  | "overview"
  | "agents"
  | "agent_detail"
  | "new_agent"
  | "automations"
  | "profile"
  | "it_portal"
  | "admin_portal";

function ShimmerBar({ className = "" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-xl bg-[#EFEAFF] border border-[#E5E0EE] ${className}`}
    />
  );
}

export function PageSkeleton({ variant = "overview" }: { variant?: SkeletonVariant }) {
  if (variant === "workspace") {
    return (
      <div className="h-screen overflow-hidden bg-[#FAF8F5] flex">
        <div className="hidden lg:flex w-68 bg-[#EFEAFF] border-r border-[#DDD3FF] p-4 flex-col justify-between shrink-0">
          <div className="space-y-4">
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              <ShimmerBar className="w-9 h-9 rounded-xl" />
              <div className="space-y-1.5 flex-1">
                <ShimmerBar className="h-4 w-28" />
                <ShimmerBar className="h-3 w-20" />
              </div>
            </div>
            <div className="space-y-2 pt-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <ShimmerBar key={i} className="h-10 w-full rounded-xl" />
              ))}
            </div>
          </div>
          <div className="space-y-2.5">
            <ShimmerBar className="h-14 w-full rounded-2xl" />
            <ShimmerBar className="h-9 w-full rounded-xl" />
          </div>
        </div>
        <div className="workspace-dot-grid flex-1 p-6 md:p-8 overflow-hidden">
          <PageSkeleton variant="overview" />
        </div>
      </div>
    );
  }

  if (variant === "agents") {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="space-y-2 flex-1">
            <ShimmerBar className="h-7 w-40" />
            <ShimmerBar className="h-4 w-96 max-w-full" />
          </div>
          <ShimmerBar className="h-11 w-36 rounded-2xl" />
        </div>
        <div className="flex flex-wrap justify-between gap-3">
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <ShimmerBar key={i} className="h-9 w-24 rounded-xl" />
            ))}
          </div>
          <ShimmerBar className="h-9 w-64 rounded-xl" />
        </div>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="bg-white border border-[#E5E0EE] rounded-3xl p-5 space-y-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <ShimmerBar className="w-9 h-9 rounded-xl" />
                  <div className="space-y-1.5">
                    <ShimmerBar className="h-4 w-32" />
                    <ShimmerBar className="h-3 w-24" />
                  </div>
                </div>
                <ShimmerBar className="h-5 w-20 rounded-full" />
              </div>
              <ShimmerBar className="h-9 w-full" />
              <div className="grid grid-cols-2 gap-2">
                <ShimmerBar className="h-8 w-full" />
                <ShimmerBar className="h-8 w-full" />
              </div>
              <ShimmerBar className="h-8 w-full" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === "agent_detail") {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-5 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2.5">
              <ShimmerBar className="h-4 w-28" />
              <div className="flex gap-2">
                <ShimmerBar className="h-8 w-56" />
                <ShimmerBar className="h-7 w-28 rounded-full" />
              </div>
            </div>
            <div className="flex gap-2">
              <ShimmerBar className="h-9 w-40 rounded-xl" />
              <ShimmerBar className="h-9 w-40 rounded-xl" />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-[#F0ECF8]">
            {Array.from({ length: 5 }).map((_, i) => (
              <ShimmerBar key={i} className="h-20 w-full rounded-2xl" />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <ShimmerBar key={i} className="h-9 w-32 rounded-xl" />
            ))}
          </div>
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4">
            <ShimmerBar className="h-5 w-48" />
            <ShimmerBar className="h-24 w-full rounded-2xl" />
            <ShimmerBar className="h-36 w-full rounded-2xl" />
          </div>
          <div className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4">
            <ShimmerBar className="h-5 w-44" />
            <ShimmerBar className="h-44 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "new_agent" || variant === "profile" || variant === "automations") {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="space-y-2">
            <ShimmerBar className="h-7 w-64" />
            <ShimmerBar className="h-4 w-88 max-w-full" />
          </div>
          <div className="flex gap-2">
            <ShimmerBar className="h-10 w-32 rounded-xl" />
            <ShimmerBar className="h-10 w-44 rounded-xl" />
          </div>
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4">
            <ShimmerBar className="h-5 w-48" />
            <div className="grid sm:grid-cols-2 gap-4">
              <ShimmerBar className="h-11 w-full" />
              <ShimmerBar className="h-11 w-full" />
            </div>
            <ShimmerBar className="h-11 w-full" />
            <ShimmerBar className="h-28 w-full rounded-2xl" />
          </div>
          <div className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4">
            <ShimmerBar className="h-5 w-44" />
            <ShimmerBar className="h-32 w-full rounded-2xl" />
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <ShimmerBar key={i} className="h-10 w-full" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (variant === "it_portal" || variant === "admin_portal") {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="space-y-2">
            <ShimmerBar className="h-7 w-72" />
            <ShimmerBar className="h-4 w-96 max-w-full" />
          </div>
          <ShimmerBar className="h-10 w-44 rounded-xl" />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="bg-white border border-[#E5E0EE] rounded-2xl p-4 space-y-2">
              <ShimmerBar className="h-3.5 w-24" />
              <ShimmerBar className="h-7 w-14" />
            </div>
          ))}
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 bg-white border border-[#E5E0EE] rounded-3xl p-5 space-y-3">
            <ShimmerBar className="h-5 w-40" />
            {Array.from({ length: 4 }).map((_, i) => (
              <ShimmerBar key={i} className="h-20 w-full rounded-2xl" />
            ))}
          </div>
          <div className="lg:col-span-8 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4">
            <ShimmerBar className="h-6 w-56" />
            <ShimmerBar className="h-28 w-full rounded-2xl" />
            <ShimmerBar className="h-44 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  // Default: Overview skeleton
  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6 shadow-sm">
        <div className="space-y-3 flex-1">
          <ShimmerBar className="h-6 w-48 rounded-full" />
          <ShimmerBar className="h-8 w-80 max-w-full" />
          <ShimmerBar className="h-4 w-full max-w-xl" />
        </div>
        <div className="flex gap-3">
          <ShimmerBar className="h-11 w-32 rounded-2xl" />
          <ShimmerBar className="h-11 w-36 rounded-2xl" />
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white border border-[#E5E0EE] rounded-2xl p-4 space-y-2.5">
            <ShimmerBar className="h-4 w-28" />
            <ShimmerBar className="h-8 w-16" />
            <ShimmerBar className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
        <ShimmerBar className="h-5 w-72" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <ShimmerBar key={i} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
      </div>
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3">
          <ShimmerBar className="h-5 w-36" />
          {Array.from({ length: 3 }).map((_, i) => (
            <ShimmerBar key={i} className="h-16 w-full rounded-2xl" />
          ))}
        </div>
        <div className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3">
          <ShimmerBar className="h-5 w-44" />
          {Array.from({ length: 3 }).map((_, i) => (
            <ShimmerBar key={i} className="h-14 w-full rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}
