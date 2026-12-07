export default function DateSortButton({ sortOrder = 'desc', onToggle, className = '' }) {
  const isAsc = sortOrder === 'asc';

  return (
    <button
      type="button"
      onClick={onToggle}
      title={isAsc ? 'Sorted oldest to newest — click to sort newest first' : 'Sorted newest to oldest — click to sort oldest first'}
      className={`inline-flex items-center gap-1.5 border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 rounded px-3 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${className}`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        className="h-4 w-4 text-gray-500"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        {isAsc ? (
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12" />
        ) : (
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h9m5-4v12m0 0l-4-4m4 4l4-4" />
        )}
      </svg>
      <span>{isAsc ? 'Date: Oldest First' : 'Date: Newest First'}</span>
    </button>
  );
}
