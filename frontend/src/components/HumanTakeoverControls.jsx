import React from 'react';

function HumanTakeoverControls({ onTakeover }) {
  return (
    <div>
      <h2>Human Takeover Controls</h2>
      <button onClick={onTakeover}>Take Over Conversation</button>
    </div>
  );
}

export default HumanTakeoverControls;
