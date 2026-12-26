import React from 'react';

function ConversationTimeline({ conversations }) {
  return (
    <div>
      <h2>Conversation Timeline</h2>
      <ul>
        {conversations.map((conversation) => (
          <li key={conversation.id}>{conversation.timestamp}: {conversation.status}</li>
        ))}
      </ul>
    </div>
  );
}

export default ConversationTimeline;
