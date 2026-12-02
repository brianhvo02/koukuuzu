import {useEffect, useState} from 'react';
import type {Airport} from '../catalog/catalog.ts';

interface Props {
  search: (query: string) => Promise<Airport[]>;
  onSelect: (airport: Airport) => void;
}

export function AirportSearch({search, onSelect}: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Airport[]>([]);

  useEffect(() => {
    let current = true;
    search(query).then((r) => current && setResults(r), () => current && setResults([]));
    return () => {
      current = false;
    };
  }, [query, search]);

  return (
    <div className="airport-search">
      <input type="search" aria-label="Airport" placeholder="Airport: ICAO, name or city" value={query} onChange={(e) => setQuery(e.target.value)} />
      {results.length > 0 && (
        <ul className="airport-results">
          {results.map((a) => (
            <li key={a.icao}>
              <button
                type="button"
                onClick={() => {
                  onSelect(a);
                  setQuery('');
                }}
              >
                <strong>{a.icao}</strong> {[a.name, a.city].filter(Boolean).join(', ')}
                {a.hasCharts === false && <span className="note"> (no charts)</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
