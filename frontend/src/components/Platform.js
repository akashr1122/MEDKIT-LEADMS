import React from 'react';
import { FaFacebook, FaInstagram } from 'react-icons/fa';

export function platformCode(value) {
  const code = String(value || '').trim().toLowerCase();
  if (code === 'facebook') return 'fb';
  if (code === 'instagram') return 'ig';
  return code;
}

export default function Platform({ value }) {
  const code = platformCode(value);
  if (!code) return null;
  return (
    <span className="lead-platform" data-platform={code} title="Platform">
      {code === 'fb' ? <><FaFacebook aria-hidden /> Facebook</>
        : code === 'ig' ? <><FaInstagram aria-hidden /> Instagram</>
        : String(value)}
    </span>
  );
}

export function PlatformFilter(props) {
  return (
    <select aria-label="Platform" {...props}>
      <option value="">All platforms</option>
      <option value="fb">Facebook</option>
      <option value="ig">Instagram</option>
      <option value="other">Other / unknown</option>
    </select>
  );
}
