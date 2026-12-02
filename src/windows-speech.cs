using System;
using System.Collections.Generic;
using System.Linq;
using System.Speech.Recognition;
using System.Text;
using System.Threading;

internal static class ShengdanSpeech
{
    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length != 1) return 2;
        try
        {
            var chinese = SpeechRecognitionEngine.InstalledRecognizers()
                .FirstOrDefault(item => item.Culture.Name == "zh-CN");
            if (chinese == null) return 3;
            using (var engine = new SpeechRecognitionEngine(chinese))
            using (var completed = new ManualResetEvent(false))
            {
                engine.LoadGrammar(new DictationGrammar());
                engine.SetInputToWaveFile(args[0]);
                var phrases = new List<string>();
                Exception failure = null;
                engine.SpeechRecognized += delegate(object sender, SpeechRecognizedEventArgs result)
                {
                    if (!String.IsNullOrWhiteSpace(result.Result.Text)) phrases.Add(result.Result.Text);
                };
                engine.RecognizeCompleted += delegate(object sender, RecognizeCompletedEventArgs result)
                {
                    failure = result.Error;
                    completed.Set();
                };
                engine.RecognizeAsync(RecognizeMode.Multiple);
                if (!completed.WaitOne(TimeSpan.FromSeconds(110))) return 4;
                if (failure != null) throw failure;
                Console.WriteLine(String.Join("\u3002", phrases));
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.GetType().Name + ": " + error.Message);
            return 1;
        }
    }
}
