document.addEventListener('DOMContentLoaded', () => {
    // DOM elements
    const blockForm = document.getElementById('blockForm');
    const domainInput = document.getElementById('domain');
    const durationInput = document.getElementById('duration');
    const timeUnitSelect = document.getElementById('timeUnit');
    const blockedList = document.getElementById('blockedList');
    const noSitesMessage = document.getElementById('noSitesMessage');
    
    // Initialize: load and display blocked sites
    loadBlockedSites();
    
    // Event listener for form submission
    blockForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      // Validate input
      const domain = sanitizeDomain(domainInput.value);
      if (!domain) {
        shakeDomainInput();
        return;
      }
      
      const duration = parseInt(durationInput.value, 10);
      if (isNaN(duration) || duration <= 0) {
        shakeDurationInput();
        return;
      }
      
      const timeUnit = timeUnitSelect.value;
      
      // Calculate expiry time (in milliseconds)
      const minutesToAdd = timeUnit === 'hours' ? duration * 60 : duration;
      const expiresAt = Date.now() + (minutesToAdd * 60 * 1000);
      
      // The background script saves the site and installs the blocking rule
      try {
        const response = await chrome.runtime.sendMessage({ action: 'blockSite', domain, expiresAt });
        if (!response || !response.ok) {
          console.error('Offdem: failed to block site', response && response.error);
          shakeDomainInput();
          return;
        }
      } catch (error) {
        console.error('Offdem: failed to block site', error);
        shakeDomainInput();
        return;
      }
      
      // Reset form
      domainInput.value = '';
      durationInput.value = '30';
      timeUnitSelect.value = 'minutes';
      
      // Refresh the list once the site is actually saved
      loadBlockedSites();
    });
    
    function sanitizeDomain(domain) {
      // Remove protocol, path, and whitespace
      let sanitized = domain.trim().toLowerCase();
      sanitized = sanitized.replace(/^(https?:\/\/)?(www\.)?/i, '');
      sanitized = sanitized.split('/')[0]; // Remove any path
      
      // Basic validation
      if (sanitized && sanitized.includes('.')) {
        return sanitized;
      }
      return '';
    }
    
    function loadBlockedSites() {
      chrome.storage.local.get('blockedSites', (data) => {
        const blockedSites = data.blockedSites || [];
        
        // Clear the current list
        while (blockedList.firstChild) {
          if (blockedList.firstChild === noSitesMessage) {
            break;
          }
          blockedList.removeChild(blockedList.firstChild);
        }
        
        // Filter out expired sites
        const now = Date.now();
        const activeSites = blockedSites.filter(site => site.expiresAt > now);
        
        // Show "no sites" message if no active blocks
        noSitesMessage.style.display = activeSites.length === 0 ? 'block' : 'none';
        
        // Add each site to the UI
        activeSites.forEach((site) => {
          const siteElement = createSiteElement(site);
          blockedList.insertBefore(siteElement, noSitesMessage);
        });
        
        // If we filtered any expired sites, update storage
        if (blockedSites.length !== activeSites.length) {
          chrome.storage.local.set({ blockedSites: activeSites });
        }
      });
    }
    
    function createSiteElement(site) {
      const siteDiv = document.createElement('div');
      siteDiv.className = 'blocked-site fade-in';
      
      const infoDiv = document.createElement('div');
      infoDiv.className = 'site-info';
      
      const domainSpan = document.createElement('div');
      domainSpan.className = 'site-domain';
      domainSpan.textContent = site.domain;
      
      const timeDiv = document.createElement('div');
      timeDiv.className = 'site-time';
      timeDiv.textContent = `Unblocks at: ${formatTime(new Date(site.expiresAt))}`;
      
      infoDiv.appendChild(domainSpan);
      infoDiv.appendChild(timeDiv);
      siteDiv.appendChild(infoDiv);
      
      return siteDiv;
    }
    
    function formatTime(date) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    
    function shakeDomainInput() {
      domainInput.classList.add('shake');
      domainInput.style.borderColor = 'red';
      
      setTimeout(() => {
        domainInput.classList.remove('shake');
        domainInput.style.borderColor = '';
      }, 500);
    }
    
    function shakeDurationInput() {
      durationInput.classList.add('shake');
      durationInput.style.borderColor = 'red';
      
      setTimeout(() => {
        durationInput.classList.remove('shake');
        durationInput.style.borderColor = '';
      }, 500);
    }
    
    // Setup auto-refresh of blocked sites list
    setInterval(loadBlockedSites, 30000); // Refresh every 30 seconds
  });