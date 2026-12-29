import React from "react";

const Footer = () => { return ( <> <style>{` .footer { width: 100%; background: #0b1120; color: #ffffff; padding: 55px 6% 0; margin-top: 50px; box-sizing: border-box; }

    .footer-container {
      max-width: 1400px;
      margin: auto;
      display: grid;
      grid-template-columns: 2fr 1fr 1fr 1fr;
      gap: 45px;
      padding-bottom: 45px;
    }

    .footer-section h3 {
      font-size: 18px;
      margin-bottom: 22px;
      color: #ffffff;
    }

    .footer-section h3::after {
      content: "";
      display: block;
      width: 35px;
      height: 3px;
      background: #22c55e;
      margin-top: 10px;
      border-radius: 5px;
    }

    .footer-logo {
      font-size: 27px;
      font-weight: 800;
      margin-bottom: 18px;
      color: #ffffff;
    }

    .footer-logo span {
      color: #22c55e;
    }

    .footer-about p {
      color: #94a3b8;
      font-size: 14px;
      line-height: 1.8;
      max-width: 320px;
    }

    .footer-section ul {
      list-style: none;
      padding: 0;
      margin: 0;
    }

    .footer-section ul li {
      margin-bottom: 13px;
    }

    .footer-section ul li a {
      color: #94a3b8;
      text-decoration: none;
      font-size: 14px;
      transition: 0.3s ease;
    }

    .footer-section ul li a:hover {
      color: #22c55e;
      padding-left: 6px;
    }

    .footer-socials {
      display: flex;
      gap: 12px;
      margin-top: 22px;
    }

    .footer-socials a {
      width: 36px;
      height: 36px;
      background: #1e293b;
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      text-decoration: none;
      font-size: 17px;
      font-weight: bold;
      transition: 0.3s ease;
    }

    .footer-socials a:hover {
      background: #22c55e;
      color: #0b1120;
      transform: translateY(-4px);
    }

    .footer-bottom {
      border-top: 1px solid #263247;
      padding: 20px 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
    }

    .footer-bottom p {
      color: #64748b;
      font-size: 13px;
      margin: 0;
    }

    @media (max-width: 900px) {
      .footer-container {
        grid-template-columns: repeat(2, 1fr);
        gap: 35px;
      }
    }

    @media (max-width: 550px) {
      .footer {
        padding: 40px 20px 0;
      }

      .footer-container {
        grid-template-columns: 1fr;
        gap: 30px;
      }

      .footer-bottom {
        flex-direction: column;
        text-align: center;
      }

      .footer-logo {
        font-size: 24px;
      }
    }
  `}</style>

  <footer className="footer">
    <div className="footer-container">

      <div className="footer-section footer-about">
        <h2 className="footer-logo">
          ⚽ Sport<span>Zone</span>
        </h2>

        <p>
          Your ultimate destination for live scores, match updates,
          sports predictions, and the latest sports news.
        </p>

        <div className="footer-socials">
          <a href="#" aria-label="Facebook">f</a>
          <a href="#" aria-label="Instagram">◎</a>
          <a href="#" aria-label="Twitter">𝕏</a>
          <a href="#" aria-label="YouTube">▶</a>
        </div>
      </div>

      <div className="footer-section">
        <h3>Quick Links</h3>
        <ul>
          <li><a href="/">Home</a></li>
          <li><a href="/matches">Live Matches</a></li>
          <li><a href="/predictions">Predictions</a></li>
          <li><a href="/scores">Scoreboard</a></li>
          <li><a href="/news">Sports News</a></li>
        </ul>
      </div>

      <div className="footer-section">
        <h3>Popular Sports</h3>
        <ul>
          <li><a href="#">Football</a></li>
          <li><a href="#">Cricket</a></li>
          <li><a href="#">Basketball</a></li>
          <li><a href="#">Tennis</a></li>
          <li><a href="#">Hockey</a></li>
        </ul>
      </div>

      <div className="footer-section">
        <h3>Support</h3>
        <ul>
          <li><a href="#">About Us</a></li>
          <li><a href="#">Contact Us</a></li>
          <li><a href="#">Privacy Policy</a></li>
          <li><a href="#">Terms & Conditions</a></li>
          <li><a href="#">Help Center</a></li>
        </ul>
      </div>

    </div>

    <div className="footer-bottom">
      <p>
        © {new Date().getFullYear()} SportZone. All Rights Reserved.
      </p>

      <p>Made with ❤️ for Sports Fans</p>
    </div>
  </footer>
</>


); };

export default Footer;