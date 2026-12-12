using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Windows.Forms;
using System.Collections.Specialized;

class ClipboardBridge {
  [STAThread]
  static int Main(string[] args) {
    try {
      Console.InputEncoding = Encoding.UTF8;
      var files = new StringCollection();
      var payload = new DataObject();
      string line;
      while ((line = Console.ReadLine()) != null) {
        if (!File.Exists(line)) throw new FileNotFoundException();
        files.Add(line);
      }
      if (files.Count == 0) return 2;
      payload.SetFileDropList(files);
      using (var bitmap = args.Length > 0 ? new Bitmap(args[0]) : null) {
        if (bitmap != null) {
          payload.SetImage(bitmap);
          payload.SetData("PNG", false, new MemoryStream(File.ReadAllBytes(args[0])));
        }
        if (Environment.GetEnvironmentVariable("LIM_CLIPBOARD_TEST") == "1") {
          Console.WriteLine(payload.GetFileDropList().Count + ":" + payload.ContainsImage());
        } else {
          Clipboard.SetDataObject(payload, true, 8, 80);
        }
      }
      return 0;
    } catch (Exception e) {
      Console.Error.WriteLine(e.Message);
      return 1;
    }
  }
}
