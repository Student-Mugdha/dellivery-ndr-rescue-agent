import React, { useEffect, useState } from 'react';
import axios from 'axios';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function NdrShipmentTable() {
  const [shipments, setShipments] = useState([]);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const fetchShipments = async () => {
      try {
        setError('');
        const response = await axios.get(
          `${API_BASE}/api/ndr?page=${page}`,
        );
        setShipments(response.data.data || []);
      } catch {
        setError('Could not load NDR shipments.');
      }
    };
    fetchShipments();
  }, [page]);

  return (
    <div>
      <h2>NDR Shipments</h2>
      {error && <p role="alert">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>AWB</th>
            <th>Brand</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {shipments.map((shipment) => (
            <tr key={shipment.awb}>
              <td>{shipment.awb}</td>
              <td>{shipment.brand}</td>
              <td>{shipment.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))}>
        Previous
      </button>
      <button type="button" onClick={() => setPage((value) => value + 1)}>
        Next
      </button>
    </div>
  );
}

export default NdrShipmentTable;
