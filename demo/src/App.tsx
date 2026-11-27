import { QueuePanel } from './components/QueuePanel';
import { SearchActivity, SearchPanel } from './components/SearchPanel';
import { TransferPanel } from './components/TransferPanel';

export function App() {
  return (
    <>
      <header className="page-header">
        <div>
          <h1>react-async-kit demo</h1>
          <p>Every server call here is simulated in the browser, with latency and failures.</p>
        </div>
        <div className="header-activity">
          <span>Search activity</span>
          <SearchActivity />
        </div>
      </header>
      <main className="grid">
        <TransferPanel />
        <SearchPanel />
        <QueuePanel />
      </main>
    </>
  );
}
