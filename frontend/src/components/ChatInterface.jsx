import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

function ChatInterface() {
  const [awb, setAwb] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Ready');
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const startConversation = async (event) => {
    event.preventDefault();
    setError('');
    if (!awb.trim()) {
      setError('Enter an AWB number.');
      return;
    }
    if (!apiKey.trim()) {
      setError('Enter the supplied TMS API key for this session.');
      return;
    }

    setLoading(true);
    setStatus('Connecting');
    try {
      const response = await axios.post(
        `${API_BASE}/api/eval/conversations`,
        { awb: awb.trim(), tms_api_key: apiKey.trim() },
      );
      setConversationId(String(response.data.conversation_id));
      setMessages(
        (response.data.messages || []).map((message) => ({
          role: 'agent',
          text: message.text,
        })),
      );
      setStatus('Active');
      setApiKey('');
    } catch (requestError) {
      setError(
        requestError.response?.data?.error ||
          'Could not start the conversation.',
      );
      setStatus('Error');
    } finally {
      setLoading(false);
    }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    setError('');
    if (!conversationId) {
      setError('Start a conversation first.');
      return;
    }
    if (!text.trim()) return;

    const customerMessage = text.trim();
    setMessages((current) => [
      ...current,
      { role: 'customer', text: customerMessage },
    ]);
    setText('');
    setLoading(true);

    try {
      const response = await axios.post(
        `${API_BASE}/api/eval/conversations/${conversationId}/messages`,
        { text: customerMessage },
      );
      setMessages((current) => [
        ...current,
        ...(response.data.messages || []).map((message) => ({
          role: 'agent',
          text: message.text,
        })),
      ]);
    } catch (requestError) {
      const message =
        requestError.response?.data?.error ||
        'Could not process the message.';
      setError(message);
      if (requestError.response?.status === 409) setStatus('Closed');
    } finally {
      setLoading(false);
    }
  };

  const clearConversation = () => {
    setConversationId(null);
    setMessages([]);
    setText('');
    setError('');
    setStatus('Ready');
  };

  return (
    <section className="chat-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Conversation workspace</p>
          <h1>Customer Rescue Chat</h1>
        </div>
        {conversationId && (
          <button type="button" className="secondary-button" onClick={clearConversation}>
            Clear
          </button>
        )}
      </header>

      <div className="chat-layout">
        <aside className="chat-controls card">
          <h2>Start conversation</h2>
          <form onSubmit={startConversation}>
            <label htmlFor="awb">AWB number</label>
            <input
              id="awb"
              value={awb}
              onChange={(event) => setAwb(event.target.value)}
              placeholder="Enter shipment AWB"
              disabled={loading || Boolean(conversationId)}
            />
            <label htmlFor="tms-key">TMS API key</label>
            <input
              id="tms-key"
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="Session-only API key"
              autoComplete="off"
              disabled={loading || Boolean(conversationId)}
            />
            <button type="submit" className="primary-button" disabled={loading || Boolean(conversationId)}>
              {loading && !conversationId ? 'Connecting...' : 'Start Conversation'}
            </button>
          </form>
          {error && <p className="error-message" role="alert">{error}</p>}

          <dl className="conversation-meta">
            <div><dt>Status</dt><dd>{status}</dd></div>
            <div><dt>Conversation</dt><dd>{conversationId || '—'}</dd></div>
            <div><dt>AWB</dt><dd>{awb || '—'}</dd></div>
          </dl>
        </aside>

        <section className="chat-card card" aria-label="Customer chat">
          <div className="chat-header">
            <div>
              <span className="status-dot" />
              <strong>Dellivery AI Agent</strong>
            </div>
            <span className="status-pill">{status}</span>
          </div>
          <div className="message-list" aria-live="polite">
            {messages.length === 0 ? (
              <div className="empty-chat">
                Start a conversation using a real sandbox AWB.
              </div>
            ) : (
              messages.map((message, index) => (
                <div
                  className={`message ${message.role}`}
                  key={`${message.role}-${index}`}
                >
                  <span className="message-role">
                    {message.role === 'agent' ? 'Dellivery AI' : 'Customer'}
                  </span>
                  <p>{message.text}</p>
                </div>
              ))
            )}
            {loading && conversationId && (
              <div className="message agent">
                <span className="message-role">Dellivery AI</span>
                <p>Processing…</p>
              </div>
            )}
            <div ref={endRef} />
          </div>
          <form className="message-composer" onSubmit={sendMessage}>
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Type a customer message"
              disabled={!conversationId || loading || status === 'Closed'}
            />
            <button type="submit" disabled={!conversationId || loading || status === 'Closed'}>
              Send
            </button>
          </form>
        </section>
      </div>
    </section>
  );
}

export default ChatInterface;
