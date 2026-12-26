import React, { useState } from 'react';
import './App.css';
import ChatInterface from './components/ChatInterface';
import OperationsDashboard from './components/OperationsDashboard';

function App() {
  const [view, setView] = useState('chat');

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">D</span>
          <div>
            <strong>Dellivery AI</strong>
            <small>NDR Rescue</small>
          </div>
        </div>
        <nav aria-label="Primary navigation">
          <button
            type="button"
            className={view === 'chat' ? 'nav-item active' : 'nav-item'}
            onClick={() => setView('chat')}
          >
            Customer Chat
          </button>
          <button
            type="button"
            className={view === 'operations' ? 'nav-item active' : 'nav-item'}
            onClick={() => setView('operations')}
          >
            Operations
          </button>
        </nav>
      </aside>

      <main className="main-content">
        {view === 'chat' ? <ChatInterface /> : <OperationsDashboard />}
      </main>
    </div>
  );
}

export default App;
