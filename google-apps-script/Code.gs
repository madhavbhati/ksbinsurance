/**
 * The KSB Insurance Hub™ — Free Gmail Auto-Mail Webhook (Google Apps Script)
 *
 * 1-Time Setup (30 seconds):
 * 1. Go to https://script.google.com and click "New project".
 * 2. Paste this entire file into Code.gs and click Save.
 * 3. Click "Deploy" -> "New deployment" -> Type: "Web app".
 * 4. Execute as: "Me" | Who has access: "Anyone" -> Click "Deploy" and authorize Gmail.
 * 5. Copy the Web App URL (https://script.google.com/macros/s/.../exec)
 *    and paste it into "Auto-Mail Settings" in your KSB Policy Header app.
 */
function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var to = (data.toEmail || 'theksb11@gmail.com').trim();
    if (!to) {
      throw new Error('Recipient email address is required.');
    }

    if (data.test) {
      GmailApp.sendEmail(
        to,
        'Auto-Mail Connected — The KSB Insurance Hub™',
        'Your KSB Policy Header web app is now connected!\n\n' +
        'Every policy PDF you upload will automatically be emailed to this address ' +
        'with your KSB renewal header (Page 1) and footer (Page 2+) attached.\n\n' +
        'The KSB Insurance Hub™ | For Renewal Contact: 9811157973 | www.ksbinsurance.in',
        { name: 'The KSB Insurance Hub' }
      );
      return ContentService
        .createTextOutput(JSON.stringify({ ok: true, toEmail: to, message: 'Test email sent to ' + to + '!' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (!data.pdfBase64) {
      throw new Error('Missing PDF attachment data.');
    }

    var filename = (data.filename || 'Policy_KSB.pdf').replace(/[^A-Za-z0-9._ -]+/g, '_');
    if (filename.toLowerCase().slice(-4) !== '.pdf') {
      filename += '.pdf';
    }

    var bytes = Utilities.base64Decode(data.pdfBase64);
    var blob = Utilities.newBlob(bytes, 'application/pdf', filename);

    GmailApp.sendEmail(
      to,
      'KSB Policy PDF — ' + filename,
      'Attached is your branded policy PDF: ' + filename + '\n\n' +
      'Sourced and serviced by The KSB Insurance Hub™\n' +
      'For Renewal Contact: 9811157973 | www.ksbinsurance.in',
      {
        attachments: [blob],
        name: 'The KSB Insurance Hub'
      }
    );

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, toEmail: to, filename: filename }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
