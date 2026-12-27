import React, { useEffect, useState } from 'react';
import axios from 'axios';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function OperationsDashboard() {
  const [overview, setOverview] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [timeline, setTimeline] = useState([]);
  const [brandPolicy, setBrandPolicy] = useState(null);
  const [operatorNotes, setOperatorNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const [overviewResponse, conversationsResponse] = await Promise.all([
        axios.get(`${API_BASE}/api/dashboard/overview`),
        axios.get(`${API_BASE}/api/conversations`, {
          params: { search, status: statusFilter },
        }),
      ]);
      setOverview(overviewResponse.data);
      setConversations(conversationsResponse.data.conversations || []);
    } catch (requestError) {
      setError(
        requestError.response?.data?.error ||
          'Could not load operations data.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [search, statusFilter]);

  const openDetails = async (id) => {
    setSelectedId(id);
    setDetail(null);
    setTimeline([]);
    setBrandPolicy(null);
    try {
      const response = await axios.get(
        `${API_BASE}/api/conversations/${id}`,
      );
      setDetail(response.data);
      if (response.data.conversation?.brand) {
        try {
          const policyResponse = await axios.get(
            `${API_BASE}/api/brand-policies/${encodeURIComponent(response.data.conversation.brand)}`,
          );
          setBrandPolicy(policyResponse.data.policy);
        } catch {
          setBrandPolicy(null);
        }
      }
      if (response.data.conversation?.awb) {
        try {
          const timelineResponse = await axios.get(
            `${API_BASE}/api/shipments/${encodeURIComponent(response.data.conversation.awb)}/timeline`,
          );
          setTimeline(timelineResponse.data.events || []);
        } catch {
          setTimeline([]);
        }
      }
    } catch (requestError) {
      setError(
        requestError.response?.data?.error ||
          'Could not load conversation details.',
      );
    }
  };

  const cards = overview
    ? [
        ['Total NDR', overview.total_ndr],
        ['Open NDR', overview.open_ndr],
        ['Contacted', overview.contacted],
        ['Resolved', overview.resolved],
        ['Rescued', overview.rescued],
        ['RTO', overview.rto],
        ['Human Takeover', overview.pending_human_takeovers],
        ['Rescue %', `${overview.rescue_percentage ?? 0}%`],
        ['Contact %', `${overview.contact_percentage ?? 0}%`],
        ['Resolution %', `${overview.resolution_percentage ?? 0}%`],
        ['Median Resolve', `${overview.median_time_to_resolve_minutes ?? 0}m`],
      ]
    : [];

  return (
    <section className="operations-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Operations control</p>
          <h1>NDR Rescue Overview</h1>
          <p className="eyebrow">
            Metrics and conversations: locally synchronized data · TMS: automatic NDR polling
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={loadDashboard}>
          Refresh
        </button>
      </header>

      {error && <p className="error-message" role="alert">{error}</p>}

      <div className="metric-grid">
        {cards.map(([label, value]) => (
          <article className="metric-card card" key={label}>
            <span>{label}</span>
            <strong>{loading ? '—' : value}</strong>
          </article>
        ))}
      </div>

      <div className="operations-layout">
        <section className="table-card card">
          <div className="table-toolbar">
            <h2>Conversations</h2>
            <div className="filters">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search AWB or brand"
              />
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="closed">Closed</option>
              </select>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>AWB</th>
                  <th>Brand</th>
                  <th>Reason</th>
                  <th>Language</th>
                  <th>Status</th>
                  <th>Human</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {conversations.map((conversation) => (
                  <tr
                    key={conversation.id}
                    className={selectedId === conversation.id ? 'selected-row' : ''}
                    onClick={() => openDetails(conversation.id)}
                  >
                    <td>{conversation.awb}</td>
                    <td>{conversation.brand || '—'}</td>
                    <td>{conversation.reason_code || '—'}</td>
                    <td>{conversation.language || '—'}</td>
                    <td>
                      <span className={`status-badge ${conversation.status}`}>
                        {conversation.status}
                      </span>
                    </td>
                    <td>{conversation.human_takeover ? 'Pending' : '—'}</td>
                    <td>{conversation.outcome || '—'}</td>
                  </tr>
                ))}
                {!loading && conversations.length === 0 && (
                  <tr>
                    <td colSpan="7" className="empty-table">
                      No conversations match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {detail && (
          <aside className="detail-card card">
            <h2>Conversation Details</h2>
            <dl className="detail-meta">
              <div><dt>AWB</dt><dd>{detail.conversation.awb}</dd></div>
              <div><dt>Status</dt><dd>{detail.conversation.status}</dd></div>
              <div><dt>Language</dt><dd>{detail.conversation.language}</dd></div>
              <div><dt>Outcome</dt><dd>{detail.conversation.outcome || '—'}</dd></div>
            </dl>
            {brandPolicy && (
              <div className="takeover-alert">
                <strong>Active brand policy</strong>
                <p>
                  Tone: {brandPolicy.tone} · Languages:{' '}
                  {(brandPolicy.supported_languages || []).join(', ')}
                </p>
              </div>
            )}
            <h3>Messages</h3>
            <div className="detail-messages">
              {detail.messages.map((message, index) => (
                <div className="detail-message" key={index}>
                  <strong>{message.sender}</strong>
                  <p>{message.content}</p>
                </div>
              ))}
              {detail.messages.length === 0 && <p className="muted">No messages yet.</p>}
            </div>
            {detail.human_takeover && (
              <div className="takeover-alert">
                <p>Human takeover: {detail.human_takeover.status}</p>
                <textarea
                  value={operatorNotes}
                  onChange={(event) => setOperatorNotes(event.target.value)}
                  placeholder="Operator notes"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await axios.post(
                      `${API_BASE}/api/conversations/${detail.conversation.id}/human-takeover`,
                      { action: 'assign', operator_name: 'Operations', notes: operatorNotes },
                    );
                    openDetails(detail.conversation.id);
                  }}
                >
                  Assign to operations
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await axios.post(
                      `${API_BASE}/api/conversations/${detail.conversation.id}/human-takeover`,
                      { action: 'resolve', operator_name: 'Operations', notes: operatorNotes },
                    );
                    openDetails(detail.conversation.id);
                  }}
                >
                  Resolve
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await axios.post(
                      `${API_BASE}/api/conversations/${detail.conversation.id}/human-takeover`,
                      { action: 'reopen', operator_name: 'Operations', notes: operatorNotes },
                    );
                    openDetails(detail.conversation.id);
                  }}
                >
                  Reopen
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={async () => {
                await axios.post(
                  `${API_BASE}/api/shipments/${encodeURIComponent(detail.conversation.awb)}/sync`,
                  {},
                );
                openDetails(detail.conversation.id);
              }}
            >
              Refresh from TMS
            </button>
            {detail.human_takeover_audit?.length > 0 && (
              <>
                <h3>Human Audit History</h3>
                <div className="detail-messages">
                  {detail.human_takeover_audit.map((item, index) => (
                    <div className="detail-message" key={`${item.action}-${index}`}>
                      <strong>{item.action}</strong>
                      <p>{item.operator_name || 'Unassigned'} · {item.created_at}</p>
                      {item.notes && <p>{item.notes}</p>}
                    </div>
                  ))}
                </div>
              </>
            )}
            <h3>Shipment Timeline</h3>
            <div className="detail-messages">
              {timeline.map((event, index) => (
                <div className="detail-message" key={`${event.type}-${index}`}>
                  <strong>{event.type}</strong>
                  <p>{event.source} · {event.created_at}</p>
                </div>
              ))}
              {timeline.length === 0 && <p className="muted">No shipment events recorded.</p>}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}

export default OperationsDashboard;
